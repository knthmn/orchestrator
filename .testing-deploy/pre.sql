LOCK TABLE model_tier, agent IN ACCESS EXCLUSIVE MODE;
CREATE TEMP TABLE prior_agent_pool_selection ON COMMIT DROP AS SELECT a.id,a.tier,t.connection_id,t.model_id,t.thinking_level FROM agent a LEFT JOIN model_tier t ON t.tier=a.tier;
CREATE TEMP TABLE prior_secret_sources ON COMMIT DROP AS SELECT * FROM secret_agent;
CREATE TEMP TABLE prior_scope_history ON COMMIT DROP AS SELECT * FROM scope_event;
CREATE TEMP TABLE prior_integration_history ON COMMIT DROP AS SELECT * FROM integration_config_change;
DO $$ BEGIN
IF EXISTS(SELECT 1 FROM agent WHERE tier NOT IN ('small','medium','large')) OR EXISTS(SELECT 1 FROM model_tier WHERE tier NOT IN ('small','medium','large')) THEN RAISE EXCEPTION 'Unexpected tier'; END IF;
END $$;
CREATE TABLE model_pool(id uuid PRIMARY KEY,name text NOT NULL,is_default boolean NOT NULL,entries jsonb NOT NULL,created_at timestamp NOT NULL DEFAULT now(),updated_at timestamp NOT NULL DEFAULT now());
CREATE UNIQUE INDEX model_pool_name_lower_index ON model_pool(lower(name));
CREATE UNIQUE INDEX model_pool_default_index ON model_pool(is_default) WHERE is_default;
INSERT INTO model_pool(id,name,is_default,entries)
SELECT gen_random_uuid(),n.tier,n.tier='medium',CASE WHEN t.connection_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('target',jsonb_build_object('kind','connection','connectionId',t.connection_id),'modelId',t.model_id,'thinkingLevel',t.thinking_level)) END FROM (VALUES('small'),('medium'),('large'))n(tier) LEFT JOIN model_tier t ON t.tier=n.tier;
ALTER TABLE agent ADD COLUMN pool_id uuid;
UPDATE agent a SET pool_id=p.id FROM model_pool p WHERE p.name=a.tier;
ALTER TABLE agent ALTER COLUMN pool_id SET NOT NULL;
DO $$ BEGIN
IF (SELECT count(*) FROM model_pool WHERE is_default)<>1 OR NOT EXISTS(SELECT 1 FROM model_pool WHERE name='medium' AND is_default) THEN RAISE EXCEPTION 'Wrong default'; END IF;
IF EXISTS(SELECT 1 FROM prior_agent_pool_selection old LEFT JOIN agent a ON a.id=old.id LEFT JOIN model_pool p ON p.id=a.pool_id WHERE a.id IS NULL OR p.name IS DISTINCT FROM old.tier OR p.entries IS DISTINCT FROM CASE WHEN old.connection_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('target',jsonb_build_object('kind','connection','connectionId',old.connection_id),'modelId',old.model_id,'thinkingLevel',old.thinking_level)) END) OR (SELECT count(*) FROM agent)<>(SELECT count(*) FROM prior_agent_pool_selection) THEN RAISE EXCEPTION 'Agent or selected model changed'; END IF;
IF EXISTS(SELECT * FROM prior_secret_sources EXCEPT SELECT * FROM secret_agent) OR EXISTS(SELECT * FROM secret_agent EXCEPT SELECT * FROM prior_secret_sources) THEN RAISE EXCEPTION 'Secret grant sources changed'; END IF;
IF EXISTS(SELECT * FROM prior_scope_history EXCEPT SELECT * FROM scope_event) OR EXISTS(SELECT * FROM scope_event EXCEPT SELECT * FROM prior_scope_history) THEN RAISE EXCEPTION 'Scope history changed'; END IF;
IF EXISTS(SELECT * FROM prior_integration_history EXCEPT SELECT * FROM integration_config_change) OR EXISTS(SELECT * FROM integration_config_change EXCEPT SELECT * FROM prior_integration_history) THEN RAISE EXCEPTION 'Integration history changed'; END IF;
END $$;
SELECT p.name,p.is_default,p.entries,count(a.id) agents FROM model_pool p LEFT JOIN agent a ON a.pool_id=p.id GROUP BY p.id ORDER BY p.name;
SELECT (SELECT count(*) FROM secret_agent) AS preserved_grant_sources,(SELECT count(*) FROM scope_event) AS preserved_scope_history,(SELECT count(*) FROM integration_config_change) AS preserved_integration_history;
