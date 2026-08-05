# AWS setup for the Bedrock vision provider

`src/services/bedrock.ts` calls Claude **Sonnet 4.5** through Bedrock's `InvokeModel` endpoint on
`bedrock-runtime`. Two separate gates must both be open before a request succeeds, and **both return
HTTP 403**, so the message text is what tells them apart.

## 1. IAM permission

The action is **`bedrock:InvokeModel`**.

> ### The trap
>
> Bedrock has two endpoints, serving different models and requiring different IAM actions:
>
> | Endpoint | Models | IAM action |
> |---|---|---|
> | `bedrock-runtime` (`InvokeModel`) — **what this app uses** | Sonnet 4.5 and earlier | `bedrock:InvokeModel` |
> | `bedrock-mantle` (Messages API) | Opus 4.7+, Opus 5, Sonnet 5, Haiku 4.5, Fable 5 | `bedrock-mantle:CreateInference` |
>
> Granting the wrong one produces a 403 reading *"not authorized to perform: X … because no
> identity-based policy allows the X action"* — naming the action you did **not** grant. It reads
> exactly like no policy is attached, which sends you looking in the wrong place.

Attach `bedrock-invokemodel-policy.json` to the IAM user whose keys are in `.env`:

```sh
aws iam put-user-policy \
  --user-name Pcai-dev-bedrock-ml \
  --policy-name BedrockInvokeModel \
  --policy-document file://aws/bedrock-invokemodel-policy.json
```

Or in the console: IAM → Users → the user → Add permissions → Create inline policy → JSON → paste.

### Why `"Resource": "*"`

Deliberate, and narrower than it looks: one action, on a service that does nothing but run
inference. A wrong resource ARN fails with the *same* "no identity-based policy allows" message as
no policy at all, so leaving ARNs out removes the one variable you cannot diagnose by reading the
error.

Tighten once it works — for cross-region inference you must allow both the inference profile and the
underlying foundation model in every region the profile can route to:

```json
"Resource": [
  "arn:aws:bedrock:us-east-1:471112660731:inference-profile/us.anthropic.claude-sonnet-4-5-20250929-v1:0",
  "arn:aws:bedrock:*::foundation-model/anthropic.claude-sonnet-4-5-20250929-v1:0"
]
```

Listing only the inference profile is the usual cause of a 403 that appears *after* the policy is
attached: the profile is authorized, the model it routes to is not.

## 2. Model access

Separate from IAM, and easy to miss: AWS Console → Bedrock → **Model access** → request access to
Anthropic models. IAM governs whether the principal may call the API; model access governs whether
the account may use that model at all.

## Which gate is blocking you

| 403 message says | Cause | Fix |
|---|---|---|
| `no identity-based policy allows bedrock:InvokeModel` | No matching Allow for this principal | §1 |
| `no identity-based policy allows bedrock-mantle:CreateInference` | Wrong endpoint's action granted, or stale code | §1 — this app needs `bedrock:InvokeModel` |
| mentions model access / not authorized for this model | Account lacks model access | §2 |
| `400 … on-demand throughput isn't supported` | Bare model ID used instead of an inference profile | Already handled — `BEDROCK_MODEL_ID` carries the `us.` prefix |

**Verify without running the app:** IAM → Users → the user → **Simulate** → service `bedrock`,
action `InvokeModel`. If the simulator says allowed but the app still 403s, the block is model
access, not IAM.
