// Dopame can restart the per-window backend on a top-level reload. Fetch the
// initial document in the current window, then activate the upstream scripts,
// Boss AI actions, and Dopame workspace enhancements.
export async function launch() {
  const acdeImport = (id) => import(id);
  let bootDone = false;
  let bootError = null;
  let bootPromise = null;

  async function waitReady(call) {
    let step = 0;
    while (true) {
      if (call?.signal?.aborted) throw Error("Action cancelled");
      const res = await fetch("/_dopame/ready", { cache: "no-store" });
      const state = await res.json();
      const statusEl = document.querySelector('[role="status"]');
      if (statusEl && !bootDone) statusEl.textContent = state.status;
      if (state.failure) throw Error(state.status || "Docmost failed to start");
      if (state.ready) break;
      if (call?.progress) call.progress(Math.min(0.8, 0.1 + step * 0.05), state.status || "Starting Docmost");
      step += 1;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (bootPromise) await bootPromise;
    if (bootError) throw bootError;
  }

  async function apiPost(path, data = {}) {
    const response = await fetch("/api/" + path, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(data),
    });
    const text = await response.text();
    let payload = {};
    try { payload = text ? JSON.parse(text) : {}; } catch {}
    if (!response.ok) {
      const msg = payload?.message || payload?.error || ("HTTP " + response.status);
      throw Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return payload.data ?? payload;
  }

  function slugify(text) {
    const clean = String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return clean || "space-" + Math.random().toString(36).slice(2, 7);
  }

  function findBodyEditor() {
    const nodes = [...document.querySelectorAll('.tiptap[contenteditable="true"]')];
    return nodes.map((el) => el.editor).find((ed) => ed?.schema?.nodes?.table) ||
      nodes.map((el) => el.editor).find((ed) => ed && ed.isEditable) ||
      null;
  }

  function extractMarkdown() {
    const titleEl = document.querySelector(".tiptap h1, [data-testid='page-title'], main h1");
    const title = (titleEl?.textContent || document.title || "Untitled").trim();
    const editorEl = [...document.querySelectorAll(".tiptap")].find((el) => el.editor?.schema?.nodes?.table) ||
      document.querySelector(".tiptap:last-of-type") ||
      document.querySelector("main");
    const lines = ["# " + title, ""];
    function serializeNode(node) {
      if (node.nodeType === 3) return node.textContent || "";
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toLowerCase();
      const inner = () => [...node.childNodes].map(serializeNode).join("");
      if (/^h[1-6]$/.test(tag)) return "#".repeat(Number(tag[1])) + " " + inner().trim() + "\n\n";
      if (tag === "p") return inner().trim() + "\n\n";
      if (tag === "br") return "\n";
      if (tag === "strong" || tag === "b") return "**" + inner() + "**";
      if (tag === "em" || tag === "i") return "*" + inner() + "*";
      if (tag === "code" && node.parentElement?.tagName.toLowerCase() !== "pre") return "`" + inner() + "`";
      if (tag === "pre") return "```\n" + (node.textContent || "").trimEnd() + "\n```\n\n";
      if (tag === "blockquote") return inner().trim().split("\n").map((l) => "> " + l).join("\n") + "\n\n";
      if (tag === "ul") return [...node.children].map((li) => "- " + serializeNode(li).trim()).join("\n") + "\n\n";
      if (tag === "ol") return [...node.children].map((li, idx) => `${idx + 1}. ` + serializeNode(li).trim()).join("\n") + "\n\n";
      if (tag === "li") return inner();
      if (tag === "img") return `![${node.getAttribute("alt") || node.getAttribute("title") || "image"}](${node.getAttribute("src") || ""})`;
      if (tag === "table") {
        const rows = [...node.querySelectorAll("tr")].map((tr) =>
          [...tr.children].map((td) => (td.textContent || "").trim().replace(/\|/g, "\\|")),
        );
        if (!rows.length) return "";
        const sep = rows[0].map(() => "---");
        return [rows[0], sep, ...rows.slice(1)].map((r) => "| " + r.join(" | ") + " |").join("\n") + "\n\n";
      }
      return inner();
    }
    if (editorEl) {
      const bodyMd = [...editorEl.childNodes].map(serializeNode).join("").replace(/\n{3,}/g, "\n\n").trim();
      if (bodyMd) lines.push(bodyMd);
    }
    const markdown = lines.join("\n").trim() + "\n";
    const plain = (editorEl?.textContent || "").trim();
    const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
    const cjk = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
    const wordCount = cjk > words ? cjk : words;
    const headings = editorEl
      ? [...editorEl.querySelectorAll("h1,h2,h3,h4")].map((el, index) => ({
          index,
          level: Number(el.tagName[1]),
          text: (el.textContent || "").trim(),
          el,
        })).filter((h) => h.text)
      : [];
    const tables = editorEl ? editorEl.querySelectorAll("table").length : 0;
    const images = editorEl ? editorEl.querySelectorAll("img").length : 0;
    return { title, url: location.pathname + location.search, markdown, wordCount, headings, tables, images };
  }

  function downloadMarkdown() {
    const info = extractMarkdown();
    const filename = (info.title.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 64) || "docmost-page") + ".md";
    const blob = new Blob([info.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  function navigateSpa(path) {
    history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  async function resolveCurrentPageId() {
    const match = location.pathname.match(/\/p\/[^/]*-([A-Za-z0-9]{8,})$/) ||
      location.pathname.match(/\/p\/([A-Za-z0-9_-]+)$/);
    if (match) {
      try {
        const info = await apiPost("pages/info", { pageId: match[1] });
        if (info?.id) return info.id;
      } catch {}
    }
    const recent = await apiPost("pages/recent", { page: 1, limit: 10 }).catch(() => ({ items: [] }));
    const items = Array.isArray(recent) ? recent : recent?.items || [];
    return items[0]?.id || null;
  }

  function installDopameToolkit() {
    if (document.getElementById("dopame-docmost-bar")) return;
    const bar = document.createElement("div");
    bar.id = "dopame-docmost-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Dopame 文档工具栏");
    bar.style.cssText =
      "position:fixed;right:16px;bottom:12px;z-index:900;display:flex;gap:6px;align-items:center;" +
      "padding:5px 8px;border-radius:8px;border:1px solid rgba(128,128,128,.35);" +
      "background:rgba(255,255,255,.94);color:#1f2328;box-shadow:0 4px 16px rgba(0,0,0,.12);" +
      "font:12px/1.3 system-ui,sans-serif;";
    const btnCss =
      "padding:4px 8px;border-radius:6px;border:1px solid rgba(128,128,128,.35);" +
      "background:#fff;color:#1f2328;cursor:pointer;font-size:12px;";

    const openWinBtn = document.createElement("button");
    openWinBtn.type = "button";
    openWinBtn.textContent = "新窗口打开";
    openWinBtn.setAttribute("aria-label", "在新 Dopame 窗口打开当前页面");
    openWinBtn.style.cssText = btnCss;
    openWinBtn.onclick = async () => {
      try {
        const { open } = await acdeImport("acde:open");
        await open("docmost", { kind: "open-path", path: location.pathname + location.search }, { newWindow: true });
      } catch (e) {
        console.error("Open new window failed:", e);
      }
    };

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.textContent = "导出 Markdown";
    exportBtn.setAttribute("aria-label", "导出当前页面为 Markdown 文件");
    exportBtn.style.cssText = btnCss;
    exportBtn.onclick = () => {
      const file = downloadMarkdown();
      exportBtn.textContent = "已导出";
      setTimeout(() => { exportBtn.textContent = "导出 Markdown"; }, 1800);
      console.log("Exported Markdown:", file);
    };

    const outlineBtn = document.createElement("button");
    outlineBtn.type = "button";
    outlineBtn.textContent = "大纲与统计";
    outlineBtn.setAttribute("aria-label", "查看当前页面大纲与字数统计");
    outlineBtn.style.cssText = btnCss;

    const drawer = document.createElement("aside");
    drawer.id = "dopame-docmost-outline";
    drawer.setAttribute("role", "region");
    drawer.setAttribute("aria-label", "页面大纲与统计");
    drawer.hidden = true;
    drawer.style.cssText =
      "position:fixed;right:16px;bottom:54px;z-index:901;width:270px;max-height:360px;overflow:auto;" +
      "padding:12px;border-radius:10px;border:1px solid rgba(128,128,128,.35);" +
      "background:#fff;color:#1f2328;box-shadow:0 8px 24px rgba(0,0,0,.16);font:12px/1.5 system-ui,sans-serif;";

    function refreshDrawer() {
      const info = extractMarkdown();
      const minutes = Math.max(1, Math.ceil(info.wordCount / 250));
      drawer.replaceChildren();
      const head = document.createElement("div");
      head.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-weight:600;";
      const hTitle = document.createElement("span");
      hTitle.textContent = "页面统计与大纲";
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "关闭";
      closeBtn.style.cssText = btnCss;
      closeBtn.onclick = () => { drawer.hidden = true; };
      head.append(hTitle, closeBtn);

      const stats = document.createElement("div");
      stats.style.cssText = "padding:6px 8px;border-radius:6px;background:#f6f8fa;margin-bottom:8px;";
      stats.textContent = `字数 ${info.wordCount} · 预计阅读 ${minutes} 分钟 · 表格 ${info.tables} · 图片 ${info.images}`;

      const list = document.createElement("div");
      if (!info.headings.length) {
        const empty = document.createElement("p");
        empty.style.margin = "4px 0";
        empty.textContent = "当前页面暂无 H1–H4 标题";
        list.append(empty);
      } else {
        for (const h of info.headings) {
          const item = document.createElement("button");
          item.type = "button";
          item.textContent = h.text;
          item.style.cssText =
            `display:block;width:100%;text-align:left;padding:4px 6px 4px ${(h.level - 1) * 10 + 6}px;` +
            "border:0;background:transparent;cursor:pointer;border-radius:4px;color:#1f2328;font-size:12px;";
          item.onclick = () => h.el.scrollIntoView({ behavior: "smooth", block: "center" });
          list.append(item);
        }
      }
      drawer.append(head, stats, list);
    }

    outlineBtn.onclick = () => {
      drawer.hidden = !drawer.hidden;
      if (!drawer.hidden) refreshDrawer();
    };

    bar.append(openWinBtn, exportBtn, outlineBtn);

    function syncVisibility() {
      const authPage = /^\/(login|setup|register|forgot-password)/.test(location.pathname);
      const isPage = location.pathname.includes("/p/");
      bar.hidden = authPage;
      exportBtn.hidden = !isPage;
      outlineBtn.hidden = !isPage;
      if (authPage || !isPage) drawer.hidden = true;
      if (!bar.isConnected && document.body) document.body.append(bar, drawer);
    }

    syncVisibility();
    const observer = new MutationObserver(syncVisibility);
    if (document.body) observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("popstate", syncVisibility);
  }

  // Register Boss AI actions and window request handlers immediately so cold-start
  // calls never hit the 10-second no_handler timeout while services boot.
  (async () => {
    try {
      const { window: appWindow } = await acdeImport("acde:window");
      appWindow.on("request", (req) => {
        if (req?.kind === "open-path" && typeof req.path === "string" && req.path.startsWith("/")) {
          navigateSpa(req.path);
        }
      });
    } catch {}

    let actions;
    try {
      ({ actions } = await acdeImport("acde:actions"));
    } catch {
      return;
    }
    if (!actions?.handle) return;

    const wrap = (fn) => async (args, call) => {
      try {
        await waitReady(call);
        const output = await fn(args || {}, call);
        return { ok: true, output };
      } catch (error) {
        return { error: { code: "action_failed", message: error?.message || String(error) } };
      }
    };

    actions.handle("list_spaces", wrap(async () => {
      const res = await apiPost("spaces", { page: 1, limit: 50 });
      const items = Array.isArray(res) ? res : res?.items || [];
      return {
        spaces: items.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      };
    }));

    actions.handle("create_space", wrap(async (args) => {
      const name = String(args.name || "").trim();
      if (!name) throw Error("Space name is required");
      const slug = String(args.slug || "").trim() || slugify(name);
      const space = await apiPost("spaces/create", { name, slug });
      return { id: space.id, name: space.name, slug: space.slug };
    }));

    actions.handle("create_page", wrap(async (args, call) => {
      const title = String(args.title || "").trim();
      if (!title) throw Error("Page title is required");
      let spaceId = args.spaceId ? String(args.spaceId).trim() : "";
      let spaceSlug = "";
      const listRes = await apiPost("spaces", { page: 1, limit: 50 });
      const spaces = Array.isArray(listRes) ? listRes : listRes?.items || [];
      if (!spaceId && args.spaceName) {
        const needle = String(args.spaceName).trim().toLowerCase();
        const found = spaces.find(
          (s) => s.name?.toLowerCase() === needle || s.slug?.toLowerCase() === needle,
        );
        if (found) { spaceId = found.id; spaceSlug = found.slug; }
      }
      if (!spaceId && spaces.length) {
        spaceId = spaces[0].id;
        spaceSlug = spaces[0].slug;
      }
      if (!spaceId) throw Error("No space found; create a space first or sign in");
      if (!spaceSlug) {
        spaceSlug = spaces.find((s) => s.id === spaceId)?.slug || "space";
      }
      const page = await apiPost("pages/create", { spaceId, title });
      const pageUrl = `/s/${spaceSlug}/p/${slugify(title)}-${page.slugId}`;
      navigateSpa(pageUrl);
      let contentInserted = false;
      if (args.content && String(args.content).trim()) {
        if (call?.progress) call.progress(0.85, "Waiting for collaborative editor");
        const deadline = Date.now() + 12000;
        while (Date.now() < deadline) {
          const ed = findBodyEditor();
          if (ed && location.pathname.includes(page.slugId)) {
            ed.chain().focus("end").insertContent(String(args.content)).run();
            contentInserted = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      return {
        id: page.id,
        slugId: page.slugId,
        title: page.title || title,
        spaceId,
        url: pageUrl,
        contentInserted,
      };
    }));

    actions.handle("search_pages", wrap(async (args) => {
      const query = String(args.query || "").trim();
      if (!query) throw Error("Search query is required");
      const body = args.spaceId ? { query, spaceId: String(args.spaceId) } : { query };
      const res = await apiPost("search", body);
      const items = Array.isArray(res) ? res : res?.items || [];
      return {
        query,
        results: items.map((item) => ({
          id: item.id,
          title: item.title,
          slugId: item.slugId,
          spaceId: item.spaceId,
          highlight: item.highlight || item.rank || "",
        })),
      };
    }));

    actions.handle("get_page_history", wrap(async (args) => {
      const pageId = args.pageId ? String(args.pageId).trim() : await resolveCurrentPageId();
      if (!pageId) throw Error("Could not determine pageId; open a page or pass pageId");
      const res = await apiPost("pages/history", { pageId });
      const items = Array.isArray(res) ? res : res?.items || [];
      return {
        pageId,
        history: items.map((h) => ({
          id: h.id,
          version: h.version,
          title: h.title,
          createdAt: h.createdAt,
        })),
      };
    }));

    actions.handle("export_page_markdown", wrap(async () => {
      const info = extractMarkdown();
      return {
        title: info.title,
        url: info.url,
        markdown: info.markdown,
        wordCount: info.wordCount,
      };
    }));
  })();

  bootPromise = (async () => {
    const status = document.querySelector('[role="status"]');
    try {
      while (true) {
        const state = await (await fetch("/_dopame/ready", { cache: "no-store" })).json();
        if (status) status.textContent = state.status;
        if (state.failure) throw Error(state.status);
        if (state.ready) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const response = await fetch(location.pathname + location.search, {
        headers: { Accept: "text/html", "x-dopame-document": "upstream" },
        cache: "no-store",
      });
      if (!response.ok) throw Error("HTTP " + response.status);
      const url = new URL(response.url);
      history.replaceState(null, "", url.pathname + url.search + location.hash);
      const source = new DOMParser().parseFromString(await response.text(), "text/html");
      const scripts = [...source.querySelectorAll("script")];
      const markers = scripts.map((script) => {
        const marker = source.createComment("script");
        script.replaceWith(marker);
        return marker;
      });
      for (const attr of source.documentElement.attributes)
        document.documentElement.setAttribute(attr.name, attr.value);
      document.documentElement.replaceChildren(source.head, source.body);
      for (const [i, script] of scripts.entries()) {
        const node = document.createElement("script");
        for (const attr of script.attributes) node.setAttribute(attr.name, attr.value);
        node.textContent = script.textContent;
        const executable = !node.type || /^(module|(text|application)\/(java|ecma)script)$/i.test(node.type);
        const wait = executable && !node.noModule && (node.src || node.type === "module")
          ? new Promise((resolve, reject) => {
              node.onload = resolve;
              node.onerror = () => reject(Error("Failed to load " + (node.src || "module")));
            }) : null;
        if (node.src && executable) node.async = false;
        markers[i].replaceWith(node);
        if (wait) await wait;
      }
      document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
      window.dispatchEvent(new Event("load"));
      installDopameToolkit();
      bootDone = true;
    } catch (error) {
      bootError = error;
      const message = document.createElement("p");
      message.setAttribute("role", "alert");
      message.textContent = "Could not open the workspace: " + error.message;
      document.body.append(message);
    }
  })();
  await bootPromise;
}
