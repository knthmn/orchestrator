const helper = `!f() {
  [ "$1" = get ] || return 0
  LC_ALL=C /usr/bin/awk '
    /^protocol=/ { protocol = substr($0, 10) }
    /^host=/ { host = tolower(substr($0, 6)) }
    /^path=/ { path = tolower(substr($0, 6)) }
    END {
      repo = ENVIRON["ORCHESTRATOR_GIT_REPOSITORY"]
      if (protocol == "https" && (host == "github.com" || host == "github.com:443") && (path == repo || path == repo ".git")) {
        print "username=x-access-token"
        print "password=" ENVIRON["ORCHESTRATOR_GIT_TOKEN"]
      }
    }'
}; f`;

export function githubGitEnvironment(
  token: string,
  repository: string,
): Record<string, string> {
  if (!token || /[\r\n\0]/.test(token))
    throw new Error("Invalid Git credential.");
  return {
    ORCHESTRATOR_GIT_TOKEN: token,
    ORCHESTRATOR_GIT_REPOSITORY: repository.toLowerCase(),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    GIT_CONFIG_KEY_1: "credential.useHttpPath",
    GIT_CONFIG_VALUE_1: "true",
    GIT_CONFIG_KEY_2: "credential.helper",
    GIT_CONFIG_VALUE_2: helper,
    GIT_ASKPASS: "/bin/false",
    GIT_TERMINAL_PROMPT: "0",
  };
}
