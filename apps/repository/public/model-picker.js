// Keep the current choice in this tab. A run retains the choice it started with.
const storageKey = "semantic-studio:next-model";
let current,
  loaded = false;
export function choice() {
  return current;
}
export function modelPicker(choices, managed = true) {
  if (loaded || !choices?.length) return;
  loaded = true;
  if (
    managed &&
    choices.some(
      (p) => p.id === "codex" && p.enabled,
    )
  )
    choices = [
      {
        id: "auto",
        label: "Auto route",
        enabled: true,
        models: [
          "adaptive",
          "routine",
          "implement",
          "architecture",
          "exceptional",
        ],
      },
      ...choices,
    ];
  const enabled = choices.filter((x) => x.enabled);
  if (!enabled.length) return;
  const box = document.createElement("div");
  box.className = "model-picker";
  box.innerHTML =
    '<span>Next call</span><select aria-label="Model provider"></select><select aria-label="Model"></select>';
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "AI budget";
  btn.onclick = () => preferences(btn);
  if (managed) box.append(btn);
  if (managed)
    budgetRequest({ op: "status" })
      .then((s) => {
        if (s.settings.paused || !s.ai) btn.textContent = "AI paused";
      })
      .catch(() => {});
  const [provider, model] = box.querySelectorAll("select");
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(storageKey));
  } catch {}
  for (const p of choices) {
    const option = new Option(
      p.label + (p.enabled ? "" : " · setup required"),
      p.id,
    );
    option.disabled = !p.enabled;
    provider.add(option);
  }
  const initial = enabled.find(
    (x) => x.id === saved?.provider && x.models.includes(saved.model),
  );
  let seen = false;
  try {
    seen = sessionStorage.getItem("studio-route-seen");
  } catch {}
  const pick =
    initial?.id === "codex" &&
    saved.model === "default" &&
    enabled[0].id === "auto" &&
    !seen
      ? null
      : initial;
  provider.value = (pick || enabled[0]).id;
  try {
    sessionStorage.setItem("studio-route-seen", "1");
  } catch {}
  function select() {
    current = { provider: provider.value, model: model.value };
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(current));
    } catch {}
    box.title =
      "Applies to new requests in this tab. " +
      (current.provider === "auto"
        ? "Check the assigned models before confirming."
        : current.provider === "codex"
          ? "Repository edits require host approval. Mini apps use a temporary directory."
          : "The selected endpoint receives the assigned inputs and returns structured drafts. No terminal access.");
  }
  function populate(previous) {
    const p = enabled.find((x) => x.id === provider.value);
    model.replaceChildren(
      ...p.models.map(
        (v) =>
          new Option(
            v === "default"
              ? "CLI default"
              : p.id === "auto"
                ? {
                    adaptive: "By task",
                    routine: "Routine",
                    implement: "Implementation",
                    architecture: "Architecture",
                    exceptional: "Extended review",
                  }[v]
                : v,
            v,
          ),
      ),
    );
    if (previous) model.value = previous;
    select();
  }
  provider.onchange = () => populate();
  model.onchange = select;
  populate(pick && saved.model);
  document
    .querySelector("header")
    .insertBefore(box, document.querySelector("header nav"));
}

const fmt = (n) => Number(n).toLocaleString();
async function budgetRequest(body) {
  const r = await fetch("/api/budget", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.error || "Budget check unavailable.");
  return result;
}
function spendingDialog(title, body, button) {
  const dialog = document.createElement("dialog");
  dialog.className = "spending";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML =
    "<form><h2></h2>" +
    body +
    '<p role="alert"></p><div class="buttons"><button type="button" autofocus>Cancel</button><button type="submit" class="primary"></button></div></form>';
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("[type=submit]").textContent = button;
  dialog.querySelector("[type=button]").onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
export async function authorize(task, llm) {
  if (
    ![
      "start",
      "launch",
      "retry",
      "review",
      "proposeGraph",
      "build",
      "pipeline",
      "policy",
      "code",
    ].includes(task)
  )
    return;
  const q = await budgetRequest({ op: "quote", task, llm });
  const dlg = spendingDialog(
    "Confirm model use",
    `<strong class="selectedModel"></strong>
 <p>${task === "review" && q.compact ? "Compact review sends developer patches and contract details. Studio checks generated files locally." : q.n === 2 ? (task === "pipeline" || task === "policy" ? "Design and evaluation each start a model." : "The API and interface workers each start a model.") : "This uses the selected account."}</p>
 ${["start", "launch", "retry"].includes(task) ? '<label class="toggle"><input type="checkbox" name="follow" checked>Follow scoped changes in the draft as they arrive</label><small>For this launch only. Uncheck to approve each batch. Prepared previews may reload. The checkout stays unchanged. Mission restrictions still apply.</small>' : ""}
 <p>Reserve <b>${fmt(q.reserve)}</b> of ${fmt(q.remaining)} available tokens. This brings today's starts to ${q.starts + q.n} of ${q.launches}.</p>
 <small>Reserves use the recent peak for this model and task plus 20%, with a minimum for startup. ${q.plan.some((x) => ["codex", "claude"].includes(x.provider)) ? "CLI workers can exceed their reserve and have no hard token cap." : "API output is limited to " + fmt(q.maxOutput) + " tokens or less per call."} Unknown usage stays reserved until midnight UTC.</small>`,
    "Allow " + q.n + (q.n === 1 ? " start" : " starts"),
  );
  dlg.querySelector(".selectedModel").textContent = q.plan
    .map(
      (m, i) =>
        (q.n === 2
          ? (task === "pipeline" || task === "policy"
              ? ["Design", "Evaluation"]
              : ["API", "Interface"])[i] + " · "
          : "") +
        m.provider +
        " / " +
        (m.model === "default" ? "CLI default (unpinned)" : m.model) +
        " · " +
        fmt(q.estimates[i]) +
        " reserved",
    )
    .join("   |   ");
  return new Promise((resolve, reject) => {
    dlg.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      dlg.close("approved");
    };
    dlg.onclose = () => {
      dlg.remove();
      if (dlg.returnValue === "approved")
        resolve({
          follow: dlg.querySelector("[name=follow]")?.checked === true,
          ticket: q.ticket,
          llm: llm ? q.llm : undefined,
        });
      else reject(Error("Cancelled before starting a model."));
    };
  });
}
async function preferences(btn) {
  let s;
  try {
    s = await budgetRequest({ op: "status" });
  } catch (e) {
    window.alert(e.message);
    return;
  }
  const opts = s.settings;
  const field = (key, label, min, max) =>
    "<label>" +
    label +
    '<input required type="number" name="' +
    key +
    '" min="' +
    min +
    '" max="' +
    max +
    '" value="' +
    opts[key] +
    '"></label>';
  const check = (key, label) =>
    '<label class="toggle"><input type="checkbox" name="' +
    key +
    '" ' +
    (opts[key] ? "checked" : "") +
    ">" +
    label +
    "</label>";
  const dialog = spendingDialog(
    "AI budget",
    `<p class="balance"><strong>${fmt(s.remaining)}</strong> of ${fmt(s.cap)} tokens available today</p>
 <progress max="${s.cap || 1}" value="${s.usage.input + s.usage.output + s.held}" aria-label="Used and reserved tokens"></progress>
 <p>${fmt(s.usage.input)} input including ${fmt(s.usage.cached)} cached, ${fmt(s.usage.output)} output and ${fmt(s.held)} held. ${s.starts} of ${opts.launches} starts used.</p>
 <div class="providerRows"></div>
 ${!s.ai ? "<p>Organization policy has paused AI.</p>" : ""}
 ${check("paused", "Pause new model work")}
 ${check("ownerOnly", "Only the host may start models")}
 <div class="limitsGrid">${field("daily", "Daily tokens", 0, 100000000)}${field("launches", "Starts per day", 0, 1000)}${field("reserve", "Minimum reserve", 1000, 10000000)}${field("maxOutput", "API output limit", 64, 8192)}</div>
 ${check("requireCap", "Only allow models with output limits (excludes Codex and Claude CLI)")}
 ${check("compact", "Verify generated files locally and omit their contents from model review")}
 <small>The lower of the organization and workspace limits applies. A reserve checks capacity before launch. Running calls can exceed it. Unknown usage stays reserved. Limits reset at midnight UTC.</small>
 <small>This workspace only. Separate CLI runs, other apps and subscriptions have their own usage. Token counts do not show remaining credits.</small>`,
    "Save limits",
  );
  for (const row of s.rows) {
    const p = document.createElement("p");
    p.textContent =
      row.provider +
      " / " +
      row.model +
      " · " +
      fmt(row.reported) +
      " reported · " +
      fmt(row.held) +
      " held";
    dialog.querySelector(".providerRows").append(p);
  }
  dialog.onclose = () => dialog.remove();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const fields = e.target.elements;
    const settings = Object.fromEntries(
      Object.keys(opts).map((k) => [
        k,
        typeof opts[k] === "boolean"
          ? fields[k].checked
          : fields[k].valueAsNumber,
      ]),
    );
    try {
      await budgetRequest({ op: "save", settings });
      btn.textContent = settings.paused ? "AI paused" : "AI budget";
      dialog.close();
    } catch (err) {
      dialog.querySelector('[role="alert"]').textContent = err.message;
    }
  };
}
