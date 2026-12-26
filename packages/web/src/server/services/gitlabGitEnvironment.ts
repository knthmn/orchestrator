export const GITLAB_GIT_USERNAME = "oauth2";

const helper = `!f() {
  [ "$1" = get ] || return 0
  LC_ALL=C /usr/bin/awk '
    /^protocol=/ { protocol = substr($0, 10) }
    /^host=/ { host = tolower(substr($0, 6)) }
    END {
      if (protocol == "https" && (host == ENVIRON["ORCHESTRATOR_GIT_HOST"] || host == ENVIRON["ORCHESTRATOR_GIT_HOST"] ":443")) {
        print "username=${GITLAB_GIT_USERNAME}"
        print "password=" ENVIRON["ORCHESTRATOR_GIT_TOKEN"]
      }
    }'
}; f`;

const HOST = /^(?=.{1,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

export function gitlabGitEnvironment(
  token: string,
  host: string,
): Record<string, string> {
  if (!token || /[\r\n\0]/.test(token))
    throw new Error("Invalid Git credential.");
  if (!HOST.test(host)) throw new Error("Invalid GitLab host.");
  return {
    ORCHESTRATOR_GIT_TOKEN: token,
    ORCHESTRATOR_GIT_HOST: host,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: helper,
    GIT_ASKPASS: "/bin/false",
    GIT_TERMINAL_PROMPT: "0",
  };
}

export function glabEnvironment(
  token: string,
  host: string,
  configDir: string,
  project: string | undefined,
): Record<string, string> {
  return {
    ...gitlabGitEnvironment(token, host),
    GITLAB_TOKEN: token,
    GITLAB_HOST: host,
    ...(project === undefined ? {} : { GITLAB_REPO: project }),
    GLAB_CONFIG_DIR: configDir,
    GLAB_NO_PROMPT: "1",
    GLAB_CHECK_UPDATE: "false",
    GLAB_SEND_TELEMETRY: "false",
    GLAB_NOTIFY_SKILL_UPDATES: "false",
    GLAB_GIT_PROTOCOL: "https",
    NO_COLOR: "1",
  };
}
