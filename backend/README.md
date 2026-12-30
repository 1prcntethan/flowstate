# FlowState backend

Phase 4 API: Cognito sign-in, profile, sessions, public profiles, follows, following leaderboard, study squads, and private avatars. The Electron app reads the public stack outputs from `.env`.

This folder is self-contained. Install and test it from `backend/`. Do not add these packages to the root Electron app.

## Deploy from a Mac

Install the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and sign in with credentials that can create Cognito, API Gateway, Lambda, DynamoDB, and S3 resources.

```bash
cd backend
cp samconfig.toml.example samconfig.toml
npm ci
export PATH="$PWD/node_modules/.bin:$PATH"
sam build
sam deploy --guided
```

When `sam deploy --guided` asks, use:

- Region: `us-west-1`
- Stack name: `flowstate-dev`
- Parameter `Stage`: `dev`
- Parameter `AlarmEmail`: leave empty, or set an inbox that should receive CloudWatch alarms
- Capabilities: `CAPABILITY_IAM`

If you set `AlarmEmail`, AWS SNS sends a confirmation message to that address. Alarms are delivered only after the recipient confirms the subscription. You can also pass it later:

```bash
sam deploy --parameter-overrides Stage=dev AlarmEmail=alerts@example.com
```

Use a real inbox you control. Do not commit that address.

`samconfig.toml` is local and should not be committed if it contains account details. The example file only sets `us-west-1`.

After deploy, the stack outputs are `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `Region`, the five table names, `AvatarsBucketName`, and `AlarmTopicArn`. CloudWatch alarms publish to that SNS topic. The topic has no subscriber unless `AlarmEmail` is set at deploy time.

Copy the three public outputs into the repo-root `.env` (see `.env.example`):

```
FLOWSTATE_API_URL=<ApiUrl>
FLOWSTATE_COGNITO_USER_POOL_ID=<UserPoolId>
FLOWSTATE_COGNITO_CLIENT_ID=<UserPoolClientId>
```

These values are public client config. Do not put AWS access keys in `.env`.

## AWS Console

Use region `us-west-1`.

- Cognito: User pools, open `flowstate-dev`. The app client is `flowstate-desktop-dev`. Sign-in is email, and the client has no secret.
- API Gateway: APIs, open the HTTP API from this stack. Routes are `GET /me`, `DELETE /me`, `POST /me/username`, `PUT /me/subjects`, `PUT /me/todos`, `POST /me/avatar-upload-url`, `POST /me/avatar/confirm`, `DELETE /me/avatar`, `POST /sessions`, `GET /sessions`, `DELETE /sessions`, `GET /users/{username}`, `POST /follows/{username}`, `DELETE /follows/{username}`, `GET /leaderboard/following`, `POST /squads`, `POST /squads/join`, `DELETE /squads/{squadId}/leave`, `GET /squads`, and `GET /squads/{squadId}/leaderboard`. Each route uses the Cognito JWT authorizer.
- Lambda: Functions whose names start with the stack name. Each function has its own DynamoDB permissions. Avatar Lambdas can only touch `avatars/*` in the private bucket.
- DynamoDB: Tables `flowstate-users-v2-dev`, `flowstate-usernames-dev`, `flowstate-sessions-v2-dev`, `flowstate-follows-dev`, and `flowstate-groups-dev`. All are on-demand with encryption at rest.
- S3: Bucket `flowstate-avatars-dev-<account>` is encrypted, blocks all public access, and stores only user-chosen 256×256 WebP photos under `avatars/{userId}/`.

## Local checks

```bash
cd backend
npm ci
npm run typecheck
npm test
sam validate --template template.yaml --region us-west-1
```

Handlers read the caller from the API Gateway JWT claim `sub`. A request body cannot choose the user. Screenshots, OCR text, embeddings, and focused app names are rejected and are not stored. Public and social responses never include email, todos, or raw session rows. Leaderboards read denormalized profile minutes with `BatchGetItem` and do not scan the sessions table.

Session writes recompute coins on the server and ignore client coin or streak values. `durationMinutes` must be an integer from 1 to 1440, `startedAt` and `endedAt` are required, and duration cannot exceed that clock by more than 2 minutes. `onTaskPercent` must be between 0 and 100. `trackingEnabled` must be a boolean when it is sent. Focus is classified on the device, so the server still trusts the client's tracking flag and focus percent. A modified client can still report those two fields.

Tracking-off sessions stay in the user's session history, but their minutes do not add to `todayMinutes`, `weekMinutes`, or the daily rollups used by leaderboards and squads.
