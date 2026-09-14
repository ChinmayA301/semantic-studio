# Semantic Studio: everyday assistant demo

[Watch the narrated walkthrough](semantic-studio-demo.mp4) · [Subtitles / transcript](semantic-studio-demo.vtt) · [Importable proposal](everyday-assistant.proposal.json)

A 2 minute 42 second, captioned and narrated edit of actual Semantic Studio browser captures. It starts with a new workflow and shows proposal import, graph inspection, interface customization, a real validation failure, a corrected run, calendar download, and a linked notes-to-tasks app. Screens are held for narration; this is an edited walkthrough, not an uninterrupted real-time screen recording.

The assistant authored the example proposal in this build session. No model account was configured, so the recording uses the explicit proposal-import path. Model, calendar, and task-service outputs are fixed synthetic fixtures. No email, invitation, calendar account, or external task system was changed. Validation, dependency execution, app rendering, handoff bindings, calendar-file download, and local task checkmarks are working features.

| Time | Chapter |
|---|---|
| 0:00 | New workflow |
| 0:07 | Describe the outcome |
| 0:15 | Validate and apply the agent proposal |
| 0:32 | Inspect the duration rule |
| 0:39 | Create and customize the frontend |
| 1:01 | Debug an invalid input |
| 1:19 | Repair and run |
| 1:31 | Download calendar event |
| 1:38 | Continue to post-meeting notes |
| 1:51 | Agent handoff and task checklist |
| 2:13 | Visual orchestration and run trace |
| 2:29 | Live connection setup |

## Run it yourself

1. Open the updated `semantic-studio` source folder, run `npm ci`, then `npm run dev` using Node 24 or newer.
2. Open the local preview. Click **New**, expand **Import agent proposal**, and paste `everyday-assistant.proposal.json`. Validate and apply.
3. Inspect the Flow, then open **App interface**. Customize labels or output components, save, and choose **Open app**.
4. Use 90 minutes to see the rule fail. Use 30 to complete the supplied scenario. Demo model and connection responses remain fixed when natural-language inputs change.
5. Download the calendar event if desired. After the meeting, follow the button to the notes app, provide notes, and create the action plan.

## What the frontend layer adds

A workflow can now expose a working app with forms, text, tables, metrics, meeting cards, task checklists, and linked follow-up actions. The frontend and graph call the same workflow runner. The source includes the reusable React renderer and the app specifications.

This is a schema-driven interface layer. It does not yet generate arbitrary custom React layouts or deploy a production website. App definitions currently live in browser storage. Calendar downloads do not send invites; task checkmarks are local. Live model, calendar, transcription, and task integrations require their actual services and credentials.

## Verification

39 automated tests passed, along with the production build, schema drift check, and existing benchmark artifact verification. Desktop and mobile app paths were exercised. The independent frontend finish review passed after two accessibility fixes: stronger secondary-text contrast and completion announcements/results focus. Video decoding completed without errors; the MP4 contains H.264 video at 1440×1080 and AAC narration.

| Frontend review finding | Final verdict |
|---|---|
| Secondary text contrast | Resolved |
| Completion announcement and results navigation | Resolved |
| Overall | Pass |
