// Yllir master screen window for macOS without a Chromium browser: a minimal window
// (no tabs, no address bar) that shows the system WebKit. Plain JXA, not a Node module.
// Usage: osascript -l JavaScript mac-window.js <url>. launch.mjs starts it detached.
ObjC.import('Cocoa');
ObjC.import('WebKit');

// Titled, closable, miniaturizable, resizable (NSWindowStyleMask values 1|2|4|8).
const MASK = 1 | 2 | 4 | 8;

/** "scheme://host:port" of an http(s) URL, or '' for any other URL. */
function originOf(url) {
  const found = /^(https?:\/\/[^\/?#]+)/i.exec(String(url));
  return found ? found[1].toLowerCase() : '';
}

/** Opens an NSURL in the default browser of the user. */
function openExternal(nsurl) {
  $.NSWorkspace.sharedWorkspace.openURL(nsurl);
}

/** Lower-cased Content-Disposition header of a response, or '' when there is none. */
function contentDisposition(response) {
  try {
    const value = response.allHeaderFields.objectForKey($('Content-Disposition'));
    return String(ObjC.unwrap(value) || '').trim().toLowerCase();
  } catch (err) {
    return ''; // not an HTTP response, so there are no headers
  }
}

/** A window with a WKWebView that fills it. The delegates are set on the web view. */
function makeWindow(width, height, configuration, delegates) {
  const rect = $.NSMakeRect(0, 0, width, height);
  const win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(rect, MASK, $.NSBackingStoreBuffered, false);
  win.setTitle($('Yllir'));
  win.setReleasedWhenClosed(false);
  win.center;
  const web = $.WKWebView.alloc.initWithFrameConfiguration(rect, configuration);
  web.setAutoresizingMask(2 | 16); // NSViewWidthSizable | NSViewHeightSizable
  web.setUIDelegate(delegates.ui);
  web.setNavigationDelegate(delegates.nav);
  win.setContentView(web);
  return { win: win, web: web };
}

function run(argv) {
  const startUrl = argv[0];
  const startOrigin = originOf(startUrl);
  const windows = []; // extra windows, kept alive until they close
  const delegates = {};

  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyRegular);

  // ObjC selectors use underscores for colons. Blocks (completion handlers) are called like functions.
  ObjC.registerSubclass({
    name: 'YllirUIDelegate',
    protocols: ['WKUIDelegate'],
    methods: {
      'webView_createWebViewWithConfiguration_forNavigationAction_windowFeatures': {
        types: ['id', ['id', 'id', 'id', 'id']],
        implementation: (webView, configuration, navigationAction, windowFeatures) => {
          const target = navigationAction.request.URL;
          if (originOf(ObjC.unwrap(target.absoluteString)) !== startOrigin) {
            openExternal(target);
            return $(); // nil: no new web view
          }
          const made = makeWindow(1280, 720, configuration, delegates);
          made.win.makeKeyAndOrderFront(null);
          windows.push(made.win);
          return made.web;
        },
      },
      'webView_runJavaScriptAlertPanelWithMessage_initiatedByFrame_completionHandler': {
        types: ['void', ['id', 'id', 'id', 'id']],
        implementation: (webView, message, frame, done) => {
          const alert = $.NSAlert.alloc.init;
          alert.setMessageText(message);
          alert.addButtonWithTitle($('OK'));
          alert.runModal;
          done();
        },
      },
      'webView_runJavaScriptConfirmPanelWithMessage_initiatedByFrame_completionHandler': {
        types: ['void', ['id', 'id', 'id', 'id']],
        implementation: (webView, message, frame, done) => {
          const alert = $.NSAlert.alloc.init;
          alert.setMessageText(message);
          alert.addButtonWithTitle($('OK'));
          alert.addButtonWithTitle($('Cancel'));
          const answer = alert.runModal; // 1000 = first button (OK)
          done(answer === 1000);
        },
      },
      'webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler': {
        types: ['void', ['id', 'id', 'id', 'id']],
        implementation: (webView, parameters, frame, done) => {
          const panel = $.NSOpenPanel.openPanel;
          panel.setAllowsMultipleSelection(parameters.allowsMultipleSelection);
          const answer = panel.runModal; // 1 = OK
          done(answer === 1 ? panel.URLs : $());
        },
      },
      'webViewDidClose': {
        types: ['void', ['id']],
        implementation: (webView) => {
          webView.window.close;
        },
      },
    },
  });

  ObjC.registerSubclass({
    name: 'YllirNavDelegate',
    protocols: ['WKNavigationDelegate'],
    methods: {
      'webView_decidePolicyForNavigationAction_decisionHandler': {
        types: ['void', ['id', 'id', 'id']],
        implementation: (webView, navigationAction, decide) => {
          const target = navigationAction.request.URL;
          const origin = originOf(ObjC.unwrap(target.absoluteString));
          const otherSite = origin !== '' && origin !== startOrigin;
          const clicked = navigationAction.navigationType === 0; // WKNavigationTypeLinkActivated
          if (otherSite && clicked) {
            openExternal(target);
            decide(0); // WKNavigationActionPolicyCancel
          } else {
            decide(1); // WKNavigationActionPolicyAllow
          }
        },
      },
      'webView_decidePolicyForNavigationResponse_decisionHandler': {
        types: ['void', ['id', 'id', 'id']],
        implementation: (webView, navigationResponse, decide) => {
          const response = navigationResponse.response;
          const download = !navigationResponse.canShowMIMEType || contentDisposition(response).startsWith('attachment');
          if (download) {
            openExternal(response.URL);
            decide(0); // cancel: the browser downloads it
          } else {
            decide(1);
          }
        },
      },
    },
  });

  ObjC.registerSubclass({
    name: 'YllirAppDelegate',
    protocols: ['NSApplicationDelegate'],
    methods: {
      'applicationShouldTerminateAfterLastWindowClosed': {
        types: ['bool', ['id']],
        implementation: (sender) => true,
      },
    },
  });

  delegates.ui = $.YllirUIDelegate.alloc.init;
  delegates.nav = $.YllirNavDelegate.alloc.init;
  app.setDelegate($.YllirAppDelegate.alloc.init);

  const main = makeWindow(1280, 800, $.WKWebViewConfiguration.alloc.init, delegates);
  main.web.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString($(startUrl))));
  main.win.makeKeyAndOrderFront(null);

  app.activateIgnoringOtherApps(true);
  app.run; // blocks until the last window closes
}
