const linkParams = new URLSearchParams(location.search);
const repo = linkParams.get("repo");
const run = linkParams.get("run");
const importRepo = linkParams.get("import");
const link = document.querySelector("#link");
link.value = location.hash.slice(1);
history.replaceState(null, "", "/join");
document.querySelector("#join").onclick = async () => {
  try {
    const r = await fetch("/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: link.value.trim().split("#").pop() }),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error);
    const q = new URLSearchParams();
    if (/^[a-f0-9-]{36}$/.test(repo || "")) q.set("repo", repo);
    if (q.has("repo") && /^[a-f0-9-]{36}$/.test(run || "")) q.set("run", run);
    if (/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(importRepo || "")) q.set("import", importRepo);
    location.replace(d.next !== "/" ? d.next
      : repo !== null || q.size ? "/repo" + (q.size ? "?" + q : "") : "/");
  } catch (e) {
    document.querySelector("#error").textContent = e.message;
  }
};
