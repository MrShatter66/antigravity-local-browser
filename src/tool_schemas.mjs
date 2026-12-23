export const TOOL_DEFINITIONS = [
  {
    name: 'browser_status',
    description:
      'Detect installed local Microsoft Edge and Google Chrome executables/versions, inspect live default-profile DevToolsActivePort availability, and show current connection mode and open tabs.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'browser_launch',
    description:
      'Launch or attach to local Microsoft Edge or Google Chrome. Default mode="managed" opens/reuses a persistent dedicated local browser window (no prompt, survives restarts). Use mode="attach" to connect to an already-running personal Edge/Chrome via DevToolsActivePort, port, or wsEndpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        browser: {
          type: 'string',
          enum: ['auto', 'edge', 'chrome'],
          description: 'Which local browser to control. Defaults to "auto" (prefers Edge if installed, otherwise Chrome).',
        },
        mode: {
          type: 'string',
          enum: ['managed', 'attach'],
          description: '"managed" (default) launches a persistent isolated profile window; "attach" connects to a running Edge/Chrome.',
        },
        headless: {
          type: 'boolean',
          description: 'Run managed browser in headless mode. Defaults to false (visible desktop window).',
        },
        profileName: {
          type: 'string',
          description: 'Persistent profile name under managed mode (default: "default").',
        },
        userDataDir: {
          type: 'string',
          description: 'Optional custom user-data-dir path.',
        },
        executablePath: {
          type: 'string',
          description: 'Optional explicit path to msedge.exe or chrome.exe.',
        },
        startUrl: {
          type: 'string',
          description: 'Optional initial URL to open.',
        },
        windowWidth: {
          type: 'integer',
          description: 'Initial browser window width in pixels (default 1366).',
        },
        windowHeight: {
          type: 'integer',
          description: 'Initial browser window height in pixels (default 900).',
        },
        proxyServer: {
          type: 'string',
          description: 'Optional proxy server URL (e.g. http://127.0.0.1:7890).',
        },
        ignoreHTTPSErrors: {
          type: 'boolean',
          description: 'Ignore self-signed TLS/HTTPS certificate errors.',
        },
        extraArgs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Additional Chromium command-line flags.',
        },
        forceRestart: {
          type: 'boolean',
          description: 'Restart managed browser even if one is already running.',
        },
        port: {
          type: 'integer',
          description: 'For attach mode: remote debugging port (supports both /json/version and Edge/Chrome 144+ DevToolsActivePort).',
        },
        wsEndpoint: {
          type: 'string',
          description: 'For attach mode: explicit ws://127.0.0.1:<port>/devtools/browser/<id> endpoint.',
        },
        connectTimeoutMs: {
          type: 'integer',
          description: 'For attach mode: handshake timeout in ms while waiting for user remote-debugging approval (default 60000).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_close',
    description:
      'Close the active tab (default) or shut down the managed browser (closeBrowser: true). For attach mode, safely detaches without killing the user personal browser unless forceCloseAttached: true.',
    inputSchema: {
      type: 'object',
      properties: {
        closeBrowser: {
          type: 'boolean',
          description: 'Set true to close the entire managed browser (or detach from attached browser). Default false closes active tab.',
        },
        forceCloseAttached: {
          type: 'boolean',
          description: 'Explicitly allow closing an attached personal browser process when closeBrowser is true.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_tabs',
    description: 'List, create, switch, or close tabs in the connected local Edge/Chrome browser.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'new', 'switch', 'close'],
          description: 'Tab operation to execute.',
        },
        url: {
          type: 'string',
          description: 'URL to open when action="new".',
        },
        targetId: {
          type: 'string',
          description: 'Target tab ID for switch/close.',
        },
        index: {
          type: 'integer',
          description: '0-based tab index for switch/close.',
        },
        match: {
          type: 'string',
          description: 'Case-insensitive URL or title substring to match for switch/close.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_navigate',
    description:
      'Navigate the active tab to a URL or go back/forward/reload. Automatically launches local Edge/Chrome in managed mode if not yet connected.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['goto', 'back', 'forward', 'reload'],
          description: 'Navigation action (default: "goto").',
        },
        url: {
          type: 'string',
          description: 'Target URL (required for action="goto").',
        },
        waitUntil: {
          type: 'string',
          enum: ['load', 'domcontentloaded', 'networkidle', 'none'],
          description: 'Wait condition after navigation (default: "load").',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Navigation timeout in milliseconds (default 30000).',
        },
        ignoreCache: {
          type: 'boolean',
          description: 'Bypass cache when action="reload".',
        },
        includeSnapshot: {
          type: 'boolean',
          description: 'If true, immediately return an interactive [eN] DOM snapshot after navigation.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_snapshot',
    description:
      'Capture a structured page snapshot with stable in-memory interactive element refs ([e1], [e2], ...) across main DOM, open Shadow DOMs, and same-origin iframes without mutating page attributes. Optional annotateScreenshot overlays visual [eN] badges.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['interactive', 'full', 'text', 'html'],
          description: 'Snapshot detail mode (default: "interactive").',
        },
        rootSelector: {
          type: 'string',
          description: 'Optional CSS selector to scope snapshot to a specific container/dialog/table.',
        },
        maxChars: {
          type: 'integer',
          description: 'Maximum text length returned (default 24000).',
        },
        annotateScreenshot: {
          type: 'boolean',
          description: 'If true, temporarily draws Set-of-Marks [eN] visual badges, captures screenshot, removes overlay, and returns both text and image.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_click',
    description:
      'Click an element located by snapshot ref (e.g. "e5"), CSS selector (supports ">>>" shadow-piercing), visible text, XPath, or viewport coordinates (x, y) using trusted CDP mouse events.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref ID from browser_snapshot (e.g. "e3").' },
        selector: { type: 'string', description: 'CSS selector (supports ">>>" for Shadow DOM / iframe piercing).' },
        role: { type: 'string', description: 'ARIA or implicit HTML role filter (e.g. "button", "tab", "switch", "link", "menuitem"). Often combined with text.' },
        text: { type: 'string', description: 'Visible text, aria-label, or placeholder match.' },
        exact: { type: 'boolean', description: 'Exact text match when using text locator.' },
        nth: { type: 'integer', description: '0-based match index when multiple elements match.' },
        xpath: { type: 'string', description: 'XPath selector.' },
        x: { type: 'number', description: 'Direct viewport X coordinate.' },
        y: { type: 'number', description: 'Direct viewport Y coordinate.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default "left").' },
        clickCount: { type: 'integer', description: '1 for single click, 2 for double click, 3 for triple click.' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['Alt', 'Control', 'Meta', 'Shift'] },
          description: 'Modifier keys held during click.',
        },
        jsClick: { type: 'boolean', description: 'Fallback to DOM element.click() instead of CDP mouse coordinates.' },
        includeSnapshot: { type: 'boolean', description: 'Include refreshed interactive snapshot after click.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_fill',
    description:
      'Focus and fill text into an input, textarea, or contenteditable element (compatible with React/Vue controlled inputs). Supports clearing, character-by-character typing delay, and pressing Enter.',
    inputSchema: {
      type: 'object',
      properties: {
        value: { type: 'string', description: 'Text value to type/insert.' },
        ref: { type: 'string', description: 'Element ref ID from browser_snapshot.' },
        selector: { type: 'string', description: 'CSS selector for the input.' },
        role: { type: 'string', description: 'ARIA or implicit HTML role filter (e.g. "textbox", "searchbox").' },
        labelText: { type: 'string', description: 'Label, aria-label, or placeholder text to locate the input.' },
        exact: { type: 'boolean', description: 'Exact match for labelText.' },
        nth: { type: 'integer', description: '0-based match index.' },
        xpath: { type: 'string', description: 'XPath selector.' },
        clear: { type: 'boolean', description: 'Clear existing content before typing (default true).' },
        typeDelayMs: { type: 'integer', description: 'Delay in ms per character (0 uses fast CDP Input.insertText).' },
        pressEnter: { type: 'boolean', description: 'Press Enter key after filling.' },
        includeSnapshot: { type: 'boolean', description: 'Include refreshed interactive snapshot after fill.' },
      },
      required: ['value'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_press_key',
    description:
      'Send trusted hardware-level keyboard keys or shortcuts via CDP (e.g. "Enter", "Escape", "Tab", "ArrowDown", "Control+a", "Control+v", "Shift+Tab", "Meta+k").',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name or modifier combo (e.g. "Enter", "Control+a", "Shift+Tab").' },
        repeat: { type: 'integer', description: 'Number of times to press the key (default 1).' },
        delayMs: { type: 'integer', description: 'Delay between repeated presses in ms (default 30).' },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_select',
    description: 'Select option(s) on a <select> dropdown element by values, visible labels, or 0-based indices.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        exact: { type: 'boolean' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        values: { type: 'array', items: { type: 'string' }, description: 'Option value attributes to select.' },
        labels: { type: 'array', items: { type: 'string' }, description: 'Visible option text labels to select.' },
        indices: { type: 'array', items: { type: 'integer' }, description: '0-based option indices to select.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_hover',
    description: 'Move mouse pointer over an element or coordinates to trigger CSS :hover menus and tooltips.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        exact: { type: 'boolean' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page or a specific scrollable container by direction/pixels, jump to top/bottom, or scroll an element into view.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: {
          type: 'string',
          enum: ['down', 'up', 'left', 'right', 'top', 'bottom', 'into_view'],
          description: 'Scroll direction or mode (default "down").',
        },
        amount: { type: 'integer', description: 'Pixels to scroll for up/down/left/right (default 600).' },
        ref: { type: 'string', description: 'Optional scrollable container ref (or element ref for into_view).' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        useWheel: { type: 'boolean', description: 'Use CDP mouseWheel event when scrolling the main viewport.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_drag',
    description: 'Drag and drop from a source element/point to a destination element/point with smooth interpolated mouse steps and optional HTML5 drag events.',
    inputSchema: {
      type: 'object',
      properties: {
        fromRef: { type: 'string' },
        fromSelector: { type: 'string' },
        fromText: { type: 'string' },
        fromXpath: { type: 'string' },
        fromX: { type: 'number' },
        fromY: { type: 'number' },
        toRef: { type: 'string' },
        toSelector: { type: 'string' },
        toText: { type: 'string' },
        toXpath: { type: 'string' },
        toX: { type: 'number' },
        toY: { type: 'number' },
        steps: { type: 'integer', description: 'Interpolated mouse move steps (default 12).' },
        html5Drag: { type: 'boolean', description: 'Also synthesize HTML5 DragEvent sequence (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_wait',
    description: 'Wait for a selector state, visible text, URL substring, network idle, custom JS predicate, or fixed sleepMs.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector to wait for.' },
        state: {
          type: 'string',
          enum: ['visible', 'attached', 'hidden', 'detached'],
          description: 'Target element/text state (default "visible").',
        },
        text: { type: 'string', description: 'Text substring to wait for on the page.' },
        anyText: {
          type: 'array',
          items: { type: 'string' },
          description: 'Wait until ANY of these substrings appears on the page (returns matchedText and matchedIndex; ideal for racing completion vs error banners).',
        },
        urlContains: { type: 'string', description: 'URL substring to wait for.' },
        networkIdle: { type: 'boolean', description: 'Wait until no network requests are in-flight for 500ms.' },
        predicateJs: { type: 'string', description: 'Zero-arg JS function string returning truthy when ready, e.g. "() => window.ready === true".' },
        sleepMs: { type: 'integer', description: 'Fixed wait duration in ms.' },
        timeoutMs: { type: 'integer', description: 'Timeout in ms (default 15000).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_screenshot',
    description:
      'Capture viewport, full-page, or element screenshot (saved to disk AND returned inline as image with automatic <1MiB compression guard), or export current page as PDF (asPdf: true).',
    inputSchema: {
      type: 'object',
      properties: {
        fullPage: { type: 'boolean', description: 'Capture entire scrollable page.' },
        format: { type: 'string', enum: ['png', 'jpeg', 'webp'], description: 'Image format (default "png").' },
        quality: { type: 'integer', description: 'Compression quality 1-100 for jpeg/webp.' },
        ref: { type: 'string', description: 'Capture only this element ref.' },
        selector: { type: 'string', description: 'Capture only this CSS selector.' },
        role: { type: 'string', description: 'Optional ARIA/HTML role filter.' },
        text: { type: 'string' },
        xpath: { type: 'string' },
        savePath: { type: 'string', description: 'Optional destination file path.' },
        returnBase64: { type: 'boolean', description: 'Return inline image block to the model (default true).' },
        asPdf: { type: 'boolean', description: 'Export page as PDF via Page.printToPDF instead of image.' },
        landscape: { type: 'boolean', description: 'Landscape orientation when asPdf is true.' },
        printBackground: { type: 'boolean', description: 'Include background graphics in PDF (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_upload_download',
    description:
      'Upload local files directly to <input type="file"> OR via intercepted native file chooser (triggerRef/triggerSelector), and manage/wait for browser downloads.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['upload', 'list_downloads', 'set_download_dir', 'wait_download'],
          description: 'Upload or download action.',
        },
        filePaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Local absolute file path(s) to upload (for action="upload").',
        },
        ref: { type: 'string', description: 'Direct <input type="file"> ref.' },
        selector: { type: 'string', description: 'Direct <input type="file"> CSS selector (default input[type="file"]).' },
        triggerRef: { type: 'string', description: 'Button ref that opens a native file chooser (upload) or starts a download (wait_download).' },
        triggerSelector: { type: 'string', description: 'Button CSS selector that triggers file chooser or download.' },
        triggerText: { type: 'string', description: 'Button text that triggers file chooser or download.' },
        downloadDir: { type: 'string', description: 'Target folder path for action="set_download_dir".' },
        timeoutMs: { type: 'integer', description: 'Timeout in ms.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_evaluate',
    description: 'Execute arbitrary synchronous or async JavaScript expression in the active page context and return the JSON-serialized result.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'JavaScript expression or IIFE to evaluate.' },
        awaitPromise: { type: 'boolean', description: 'Await returned Promises (default true).' },
      },
      required: ['expression'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_run_steps',
    description:
      'Execute a batch sequence of browser actions (navigate, click, fill, press_key, select, hover, scroll, drag, wait, evaluate, snapshot, screenshot) in one tool call for high-speed multi-step or bulk UI automation.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['navigate', 'click', 'fill', 'press_key', 'select', 'hover', 'scroll', 'drag', 'wait', 'evaluate', 'snapshot', 'screenshot'],
              },
            },
            required: ['action'],
            additionalProperties: true,
          },
          description: 'Ordered array of step objects, each with an "action" field and that action parameters.',
        },
        stopOnError: {
          type: 'boolean',
          description: 'Stop executing remaining steps if a step fails (default true).',
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_diagnostics',
    description:
      'Inspect captured console logs/JS errors, network requests, and API response bodies, clear buffers, or emulate viewport/mobile/userAgent/colorScheme/geolocation/timezone/offline conditions.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['console', 'network', 'response_body', 'clear', 'emulate'],
          description: 'Diagnostic or emulation action.',
        },
        level: { type: 'string', description: 'Filter console logs by level (e.g. "error", "warning", "log").' },
        urlContains: { type: 'string', description: 'Filter network requests by URL substring.' },
        resourceType: { type: 'string', description: 'Filter network requests by type (Fetch, XHR, Document, Script, etc.).' },
        onlyErrors: { type: 'boolean', description: 'Only return failed or HTTP >=400 network requests.' },
        requestId: { type: 'string', description: 'Request ID from network listing for action="response_body".' },
        limit: { type: 'integer', description: 'Maximum entries to return (default 100).' },
        maxChars: { type: 'integer', description: 'Maximum response body characters to return.' },
        width: { type: 'integer', description: 'Emulated viewport width.' },
        height: { type: 'integer', description: 'Emulated viewport height.' },
        deviceScaleFactor: { type: 'number', description: 'Emulated DPR (default 1).' },
        mobile: { type: 'boolean', description: 'Enable mobile layout and touch emulation.' },
        userAgent: { type: 'string', description: 'Custom User-Agent string.' },
        colorScheme: { type: 'string', enum: ['light', 'dark'], description: 'Emulated prefers-color-scheme.' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        accuracy: { type: 'number' },
        timezoneId: { type: 'string', description: 'IANA timezone ID (e.g. "Asia/Shanghai").' },
        locale: { type: 'string', description: 'BCP-47 locale (e.g. "zh-CN").' },
        offline: { type: 'boolean', description: 'Simulate offline network.' },
        latencyMs: { type: 'integer', description: 'Additional network latency in ms.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_session',
    description:
      'Manage JS alert/confirm/prompt dialogs (auto-dismiss deadlock protection, pre-arming next dialog, manual handling), Cookies, localStorage/sessionStorage, and storageState export/import.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'dialog_status',
            'set_dialog_policy',
            'arm_dialog',
            'handle_dialog',
            'get_cookies',
            'set_cookie',
            'clear_cookies',
            'get_storage',
            'set_storage',
            'export_state',
            'import_state',
          ],
          description: 'Session/dialog/storage action.',
        },
        dialogPolicy: {
          type: 'string',
          enum: ['auto_dismiss', 'auto_accept', 'manual'],
          description: 'Policy for JS dialogs (default "auto_dismiss").',
        },
        accept: { type: 'boolean', description: 'Accept (true) or dismiss (false) dialog.' },
        promptText: { type: 'string', description: 'Input text when accepting a JS prompt().' },
        urls: { type: 'array', items: { type: 'string' }, description: 'Optional URL filter for get_cookies.' },
        cookie: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            value: { type: 'string' },
            url: { type: 'string' },
            domain: { type: 'string' },
            path: { type: 'string' },
            secure: { type: 'boolean' },
            httpOnly: { type: 'boolean' },
            sameSite: { type: 'string', enum: ['Strict', 'Lax', 'None'] },
            expires: { type: 'number' },
          },
          required: ['name', 'value'],
          additionalProperties: true,
        },
        storageType: { type: 'string', enum: ['local', 'session'], description: 'Storage kind (default "local").' },
        entries: { type: 'object', additionalProperties: true, description: 'Key-value map to write to storage (null removes key).' },
        statePath: { type: 'string', description: 'JSON file path for export_state / import_state.' },
        stateData: { type: 'object', additionalProperties: true, description: 'Inline state JSON for import_state.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
];

export async function dispatchTool(manager, name, args = {}) {
  switch (name) {
    case 'browser_status':
      return manager.status();
    case 'browser_launch':
      return manager.launch(args);
    case 'browser_close':
      return manager.close(args);
    case 'browser_tabs':
      return manager.tabs(args);
    case 'browser_navigate':
      return manager.navigate(args);
    case 'browser_snapshot':
      return manager.snapshot(args);
    case 'browser_click':
      return manager.click(args);
    case 'browser_fill':
      return manager.fill(args);
    case 'browser_press_key':
      return manager.pressKey(args);
    case 'browser_select':
      return manager.select(args);
    case 'browser_hover':
      return manager.hover(args);
    case 'browser_scroll':
      return manager.scroll(args);
    case 'browser_drag':
      return manager.drag(args);
    case 'browser_wait':
      return manager.wait(args);
    case 'browser_screenshot':
      return manager.screenshot(args);
    case 'browser_upload_download':
      return manager.uploadDownload(args);
    case 'browser_evaluate':
      return manager.evaluate(args);
    case 'browser_run_steps':
      return manager.runSteps(args);
    case 'browser_diagnostics':
      return manager.diagnostics(args);
    case 'browser_session':
      return manager.session(args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function formatMcpToolResult(rawResult) {
  if (!rawResult || typeof rawResult !== 'object') {
    return {
      content: [{ type: 'text', text: String(rawResult ?? 'OK') }],
      isError: false,
    };
  }

  const content = [];
  const copy = { ...rawResult };
  const image = copy.image;
  delete copy.image;

  // Compact text representation: for snapshot results, lead with the readable snapshot text
  if (typeof copy.text === 'string' && Array.isArray(copy.elements)) {
    const meta = { ...copy };
    const snapText = meta.text;
    delete meta.text;
    delete meta.elements;
    content.push({
      type: 'text',
      text: `${snapText}\n\n${JSON.stringify(meta)}`,
    });
  } else {
    content.push({
      type: 'text',
      text: JSON.stringify(copy, null, 2),
    });
  }

  if (image && image.data && image.mimeType) {
    content.push({
      type: 'image',
      data: image.data,
      mimeType: image.mimeType,
    });
  }

  return { content, isError: false };
}
