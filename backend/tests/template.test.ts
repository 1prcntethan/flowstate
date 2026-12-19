import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const template = readFileSync(new URL("../template.yaml", import.meta.url), "utf8");

describe("SAM template", () => {
  it("defines the stage, Cognito client, JWT API, and five on-demand tables", () => {
    expect(template).toContain("Default: dev");
    expect(template).toContain("AllowedValues: [dev, prod]");
    expect(template).toContain("GenerateSecret: false");
    expect(template).toContain("ALLOW_USER_SRP_AUTH");
    expect(template).toContain("ALLOW_REFRESH_TOKEN_AUTH");
    expect(template).toContain("AutoVerifiedAttributes: [email]");
    expect(template).toContain("DefaultAuthorizer: CognitoAuth");
    expect(template).toContain("flowstate-users-v2-${Stage}");
    expect(template).toContain("flowstate-usernames-${Stage}");
    expect(template).toContain("flowstate-sessions-v2-${Stage}");
    expect(template).toContain("flowstate-follows-${Stage}");
    expect(template).toContain("flowstate-groups-${Stage}");
    expect(template).toContain("followeeId-index");
    expect(template).toContain("userId-index");
    expect(template).toContain("inviteCode-index");
    expect(template).toContain("PAY_PER_REQUEST");
    expect(template).toContain("SSEEnabled: true");
    expect(template).toContain("nodejs22.x");
    expect(template).toContain("BuildMethod: esbuild");
    for (const output of ["ApiUrl", "UserPoolId", "UserPoolClientId", "Region", "UsersTableName", "GroupsTableName"]) {
      expect(template).toContain(`${output}:`);
    }
  });
});
