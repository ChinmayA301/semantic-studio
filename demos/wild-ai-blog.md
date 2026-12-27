# Wild AI blog demo

Open a normal Semantic Studio session, choose **New live blog demo**, and import the pinned Flask tutorial. Use a disposable account in the preview.

> Reject whitespace-only titles on create and edit. Explain the rule in both forms. On a failed save preserve the submitted fields, including an empty body. Keep the existing login and ownership checks.

Change the graph from title presence to **trimmed title length < 1**. Suggest the zero and one examples, compile the draft, and authorize the two scoped workers if needed. Start the trusted Flask preview and open the blog.

## Observed comparison

| Input | HTTP / SQLite | Result |
| --- | --- | --- |
| Three spaces through the prepared browser form | Native validation prevented a POST | No post |
| The same title sent directly to Flask | POST /create returned 200 and only SELECT appeared | The form returned “Title is required”; no post |
| Valid title with a body | POST /create returned 302; SELECT, INSERT and COMMIT appeared | The post was visible after redirect |

See **Repository map → Create** or **Live flow → Backend traces**. The recorded traces are draft-scoped examples and do not prove how future agent patches behave. The shareable source package contains the tutorial flow and the outcome summary. Local test data, private replay captures, editor sessions and credentials stay in the owner's profile.
