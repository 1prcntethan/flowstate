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
    expect(template).toContain("MinimumLength: 12");
    expect(template).toContain("RequireUppercase: true");
    expect(template).toContain("RequireLowercase: true");
    expect(template).toContain("RequireNumbers: true");
    expect(template).toContain("RequireSymbols: true");
    expect(template).toContain("DefaultAuthorizer: CognitoAuth");
    expect(template).toContain("flowstate-users-v2-${Stage}");
    expect(template).toContain("flowstate-usernames-${Stage}");
    expect(template).toContain("flowstate-sessions-v2-${Stage}");
    expect(template).toContain("flowstate-follows-${Stage}");
    expect(template).toContain("flowstate-groups-${Stage}");
    expect(template).toContain("flowstate-blocks-${Stage}");
    expect(template).toContain("flowstate-reports-${Stage}");
    expect(template).toContain("/reports");
    expect(template).toContain("/blocks/{username}");
    expect(template).toContain("followeeId-index");
    expect(template).toContain("userId-index");
    expect(template).toContain("inviteCode-index");
    expect(template).toContain("blockedId-index");
    expect(template).toContain("targetUserId-index");
    expect(template).toContain("${AvatarsBucket.Arn}/pending/*");
    expect(template).toContain("PAY_PER_REQUEST");
    expect(template).toContain("SSEEnabled: true");
    expect(template).toContain("PointInTimeRecoveryEnabled: true");
    expect(template).toContain("DeletionProtectionEnabled: true");
    expect(template).toContain("DeletionPolicy: Retain");
    expect(template).toContain("UpdateReplacePolicy: Retain");
    expect(template.match(/PointInTimeRecoveryEnabled: true/g)?.length).toBe(7);
    expect(template.match(/DeletionProtectionEnabled: true/g)?.length).toBe(7);
    expect(template.match(/DeletionPolicy: Retain/g)?.length).toBe(7);
    expect(template.match(/UpdateReplacePolicy: Retain/g)?.length).toBe(7);
    expect(template).toContain("nodejs22.x");
    expect(template).toContain("BuildMethod: esbuild");
    for (const output of ["ApiUrl", "UserPoolId", "UserPoolClientId", "Region", "UsersTableName", "GroupsTableName"]) {
      expect(template).toContain(`${output}:`);
    }
    for (const route of [
      "/users/{username}",
      "/follows/{username}",
      "/leaderboard/following",
      "/leaderboard/followers",
      "/squads",
      "/squads/join",
      "/squads/{squadId}/leave",
      "/squads/{squadId}/leaderboard",
    ]) {
      expect(template).toContain(route);
    }
    expect(template).toContain("FOLLOWS_TABLE");
    expect(template).toContain("GROUPS_TABLE");
    expect(template).toContain("dynamodb:BatchGetItem");
    expect(template).toContain("AvatarsBucket:");
    expect(template).toContain("BlockPublicAcls: true");
    expect(template).toContain("RestrictPublicBuckets: true");
    expect(template).toContain("SSEAlgorithm: AES256");
    expect(template).toContain("/me/avatar-upload-url");
    expect(template).toContain("/me/avatar/confirm");
    expect(template).toContain("/me/avatar");
    expect(template).toContain("s3:PutObject");
    expect(template).toContain("s3:GetObject");
    expect(template).toContain("s3:HeadObject");
    expect(template).toContain("s3:DeleteObject");
    expect(template).toContain("${AvatarsBucket.Arn}/avatars/*");
    expect(template).toContain("${AvatarsBucket.Arn}/pending/*");
    expect(template).toContain("ExpirePendingAvatars");
    expect(template).toContain("Prefix: pending/");
    expect(template).toContain("ExpirationInDays: 1");
    expect(template).toContain("AVATARS_BUCKET");
    expect(template).toContain("ThrottlingRateLimit: 50");
    expect(template).toContain("ThrottlingBurstLimit: 100");
    expect(template).toContain("POST /sessions");
    expect(template).toContain("DetailedMetricsEnabled: true");
    expect(template).toContain("flowstate-alarms-${Stage}");
    expect(template).toContain("flowstate-api-5xx-${Stage}");
    expect(template).toContain("flowstate-api-latency-${Stage}");
    expect(template).toContain("flowstate-post-session-errors-${Stage}");
    expect(template).toContain("AlarmTopicArn:");
    expect(template).toContain("AlarmEmail:");
    expect(template).toContain("HasAlarmEmail:");
    expect(template).toContain("AlarmEmailSubscription:");
    expect(template).toContain("Protocol: email");
    expect(template).toContain("Endpoint: !Ref AlarmEmail");
    expect(template).not.toMatch(/AlarmEmail:[\s\S]*Default: (?!"")/);
    expect(template).toContain("SesEmailIdentity:");
    expect(template).toContain("SesFromEmail:");
    expect(template).toContain("HasSesIdentity:");
    expect(template).toContain("EmailSendingAccount: DEVELOPER");
    expect(template).toContain("arn:aws:ses:${AWS::Region}:${AWS::AccountId}:identity/${SesEmailIdentity}");
    expect(template).toContain("!Ref AWS::NoValue");
  });
});
