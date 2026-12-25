import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

export type CognitoAdmin = {
  deleteUser(userId: string, email?: string | null): Promise<void>;
};

export const noopCognitoAdmin: CognitoAdmin = {
  async deleteUser() {
    return;
  },
};

function isMissingUser(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "UserNotFoundException");
}

export function cognitoAdmin(): CognitoAdmin {
  const poolId = process.env.USER_POOL_ID ?? "";
  const client = new CognitoIdentityProviderClient({});
  return {
    async deleteUser(userId, email) {
      if (!poolId) throw new Error("USER_POOL_ID is not configured");
      const lookupBySub = async () => {
        const listed = await client.send(
          new ListUsersCommand({
            UserPoolId: poolId,
            Filter: `sub = "${userId.replace(/"/g, "")}"`,
            Limit: 1,
          }),
        );
        return listed.Users?.[0]?.Username ?? "";
      };
      let username = email?.trim() || (await lookupBySub());
      if (!username) throw new Error("Could not find the Cognito user to delete");
      try {
        await client.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: username }));
      } catch (error) {
        if (!isMissingUser(error)) throw error;
        const fallback = await lookupBySub();
        if (!fallback || fallback === username) return;
        try {
          await client.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: fallback }));
        } catch (retryError) {
          if (!isMissingUser(retryError)) throw retryError;
        }
      }
    },
  };
}
