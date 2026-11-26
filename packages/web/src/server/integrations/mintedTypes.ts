import { githubAppMinted } from "@/server/integrations/githubApp";
import type { MintedType } from "@/server/integrations/minting";

export const builtInMintedTypes: MintedType[] = [githubAppMinted];
