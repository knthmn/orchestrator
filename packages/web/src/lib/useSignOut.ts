import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { authClient } from "@/lib/authClient";

export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return async function signOut() {
    await authClient.signOut({
      fetchOptions: {
        onSuccess: async () => {
          await navigate({ to: "/" });
          // Otherwise user-private data still lives in cache. Cleared after leaving,
          // so a page still mounted cannot refetch it against the ended session.
          queryClient.clear();
        },
      },
    });
  };
}
