import type { MachineArch } from "@/server/machines/images";

export type CliBuild = {
  url: string;
  sha256: string;
  member?: string;
};

export type IntegrationCli = {
  name: string;
  version: string;
  builds: Readonly<Record<MachineArch, CliBuild>>;
};

export const INTEGRATIONS_GUEST_PATH = "/opt/integrations";
export const INTEGRATIONS_BIN_PATH = `${INTEGRATIONS_GUEST_PATH}/bin`;
export const COMMAND_PATH = `${INTEGRATIONS_BIN_PATH}:/usr/local/bin:/usr/bin:/bin`;

export function cliPath(name: string): string {
  return `${INTEGRATIONS_BIN_PATH}/${name}`;
}

export const ghCli: IntegrationCli = {
  name: "gh",
  version: "2.108.0",
  builds: {
    x64: {
      url: "https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_amd64.tar.gz",
      sha256:
        "09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e",
      member: "gh_2.108.0_linux_amd64/bin/gh",
    },
    arm64: {
      url: "https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_arm64.tar.gz",
      sha256:
        "46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02",
      member: "gh_2.108.0_linux_arm64/bin/gh",
    },
  },
};

export const glabCli: IntegrationCli = {
  name: "glab",
  version: "1.140.0",
  builds: {
    x64: {
      url: "https://gitlab.com/gitlab-org/cli/-/releases/v1.140.0/downloads/glab_1.140.0_linux_amd64.tar.gz",
      sha256:
        "122d79b077a23cebe169e9fc529b2fb94dcb7591babf9dfd6ece0ef32ef12b3c",
      member: "bin/glab",
    },
    arm64: {
      url: "https://gitlab.com/gitlab-org/cli/-/releases/v1.140.0/downloads/glab_1.140.0_linux_arm64.tar.gz",
      sha256:
        "1ba946e3599f9a32ffde4726c11aa9a24e7640ae80c6933a03e754e5600767b5",
      member: "bin/glab",
    },
  },
};

export const ntnCli: IntegrationCli = {
  name: "ntn",
  version: "0.23.38",
  builds: {
    x64: {
      url: "https://ntn.dev/releases/v0.23.38/ntn-x86_64-unknown-linux-musl.tar.gz",
      sha256:
        "71e82f9aa21a477ac9b9f1a8b45f6a13ad82ae7cd87b9b55cc3f0955c4477c4a",
      member: "ntn-x86_64-unknown-linux-musl/ntn",
    },
    arm64: {
      url: "https://ntn.dev/releases/v0.23.38/ntn-aarch64-unknown-linux-musl.tar.gz",
      sha256:
        "04831ec267c1113a8653ee2e265d63b6d31ae660b670d7d2d3efadfd74a58a02",
      member: "ntn-aarch64-unknown-linux-musl/ntn",
    },
  },
};
