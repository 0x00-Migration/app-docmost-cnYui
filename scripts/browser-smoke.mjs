import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, createConnection } from "node:net";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
const { chromium } = await import(process.env.TEST_PLAYWRIGHT);

// Bridge Chromium's HTTP and upgraded connections to the acdev private channel.
const gateway = createServer(client => {
  const app = createConnection(join(process.env.ACDE_APP_SOCKETS, "3000.sock"));
  app.once("error", () => client.destroy());
  client.once("error", () => app.destroy());
  client.on("close", () => app.destroy());
  client.pipe(app).pipe(client);
});
await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + gateway.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
const first = await browser.newContext();
const a = await first.newPage();
async function until(check, message, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) { console.log(message); return; }
    await pause(700);
  }
  throw Error("Timed out: " + message);
}
async function post(path, data) {
  const response = await first.request.post(origin + "/api/" + path, { data });
  assert(response.ok(), path + ": " + response.status() + " " + (response.ok() ? "" : (await response.text()).slice(0,240)));
  const body = await response.json();
  return body.data ?? body;
}
const bodySelector = '.tiptap[contenteditable="true"]';
async function editorAction(page, command, value) {
  return page.locator(bodySelector).evaluateAll((elements, args) => {
    const editor = elements.map(el => el.editor).find(ed => ed?.schema.nodes.table);
    if (!editor) return false;
    if (args.command === 'append') return editor.chain().focus('end').insertContent(args.value).run();
    return editor.commands[args.command](args.value);
  }, {command, value});
}
try {
  await until(async () => {
    const state = await fetch(origin + "/_dopame/ready").then(r => r.json()).catch(() => ({}));
    if (state.failure) throw Error(state.status);
    return state.ready;
  }, "Packaged Docmost is ready", 160000);
  await a.goto(origin);
  await a.getByRole("textbox").first().waitFor();
  const password = randomBytes(20).toString("hex");
  await post("auth/setup", { workspaceName: "Dopame QA", name: "Editor", email: "qa@example.test", password });
  await post("auth/login", { email: "qa@example.test", password });
  const space = await post("spaces/create", {name: "Notebook", slug: "notebook"});
  const page = await post("pages/create", {spaceId: space.id, title: "Minutes"});
  const sibling = await post("pages/create", {spaceId: space.id, title: "Agenda"});
  console.log("Created admin, workspace, space and both pages");
  const url = origin + "/s/notebook/p/minutes-" + page.slugId;
  const second = await browser.newContext({storageState: await first.storageState()});
  const b = await second.newPage();
  await Promise.all([a.goto(url), b.goto(url)]);
  await until(() => editorAction(a, "append", "pomegranate report"), "First window edits the page");
  await until(() => b.locator(bodySelector).filter({hasText:"pomegranate report"}).count(), "Second isolated window receives the edit");
  await editorAction(b, "append", " confirmed");
  await until(() => a.locator(bodySelector).filter({hasText:"confirmed"}).count(), "First window receives the other editor's change");
  await editorAction(a, "insertTable", {rows:2, cols:2, withHeaderRow:true});
  await b.locator('.tiptap table').first().waitFor();
  const attachment = await first.request.post(origin + "/api/files/upload", {multipart: {
    pageId: page.id, file:{ name:"pixel.png", mimeType:"image/png", buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAT0lEQVR4nM3OQQEAIBCAMCSIcWxld/9XQJZga99DicRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjL8D0wNDZAEhwjKw/gAAAABJRU5ErkJggg==", "base64") }
  }});
  assert(attachment.ok(), "Image upload returned " + attachment.status());
  const document = await attachment.json();
  const file = document.data ?? document;
  await editorAction(a, "append", {type:"image", attrs:{src:"/files/"+file.id+"/"+file.fileName, attachmentId:file.id, title:file.fileName}});
  await until(() => b.locator('.tiptap img').evaluateAll(images => images.some(img => img.complete && img.naturalWidth === 48)), "Uploaded image and table render in the second editor");
  const tree = a.getByRole("tree");
  const agenda = tree.getByText("Agenda", {exact:true});
  const minutes = tree.getByText("Minutes", {exact:true});
  const movedResponse = a.waitForResponse(r => new URL(r.url()).pathname === "/api/pages/move");
  const row = minutes.locator('xpath=ancestor::*[@role="treeitem"][1]');
  await agenda.dragTo(row, {targetPosition:{x:45, y:2}});
  assert((await movedResponse).ok(), "Move request from the tree succeeded");
  const moved = await post("pages/info", {pageId:sibling.id});
  assert(moved.position < page.position && !moved.parentPageId, "Dragged Agenda before Minutes");
  console.log("Dragged Agenda above Minutes and verified the saved order");
  await until(async () => JSON.stringify(await post("search",{query:"pomegranate",spaceId:space.id})).includes(page.id), "Search finds a word present only in the body");
  await pause(61000);
  await editorAction(a, "append", " archived revision");
  await until(async () => {
    const history = await post("pages/history", {pageId:page.id});
    return JSON.stringify(history).includes(page.id);
  }, "Page history contains a saved revision", 45000);
  await editorAction(a, "append", " MARK_TO_REMOVE");
  await until(() => b.locator(bodySelector).filter({hasText:"MARK_TO_REMOVE"}).count(), "Newer edit reached the second editor");
  await a.locator('button:has(svg.tabler-icon-dots)').last().click();
  await a.getByText("Page history", {exact:true}).last().click();
  await a.locator('[role=dialog] nav button').first().click();
  await a.getByRole('button',{name:"Restore this version", exact:true}).click();
  await a.getByRole("button",{name:"Confirm restore",exact:true}).click();
  await until(async () => !(await b.locator(bodySelector).filter({hasText:"MARK_TO_REMOVE"}).count()) && await b.locator(bodySelector).filter({hasText:"pomegranate"}).count(), "Restored the old revision in both windows");
} catch (e) {
  console.error("Last page:", new URL(a.url()).pathname, (await a.locator("body").innerText({timeout:2000}).catch(()=>"")).slice(0,230));
  throw e;
} finally {
  await browser.close();
  gateway.close();
}
