DO $$ BEGIN
IF (SELECT count(*) FROM model_pool)<>3 OR (SELECT count(*) FROM model_pool WHERE is_default)<>1 OR NOT EXISTS(SELECT 1 FROM model_pool WHERE name='medium' AND is_default) THEN RAISE EXCEPTION 'Incorrect initial pools'; END IF;
IF EXISTS(SELECT 1 FROM agent a LEFT JOIN model_pool p ON p.id=a.pool_id WHERE p.id IS NULL) THEN RAISE EXCEPTION 'Agent has no valid pool'; END IF;
IF EXISTS(SELECT 1 FROM model_pool_pick) OR EXISTS(SELECT 1 FROM model_connection_activity) OR EXISTS(SELECT 1 FROM model_connection WHERE capacity_weight<>1) THEN RAISE EXCEPTION 'Unexpected initial picks, activity or weights'; END IF;
END $$;
SELECT count(*) AS pools,count(*) FILTER(WHERE is_default) AS default_pools FROM model_pool;
SELECT count(*) AS agents,count(*) FILTER(WHERE pool_id IS NULL) AS agents_without_pool FROM agent;
SELECT (SELECT count(*) FROM model_pool_pick) AS picks,(SELECT count(*) FROM model_connection_activity) AS activity,(SELECT count(*) FROM model_connection WHERE capacity_weight<>1) AS nondefault_weights;
SELECT (SELECT count(*) FROM secret_agent) AS grant_sources,(SELECT count(*) FROM scope_event) AS scope_history,(SELECT count(*) FROM integration_config_change) AS integration_history;
