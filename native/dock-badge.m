#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <node_api.h>

// Electron puts a page's navigator.setAppBadge() count on the Dock icon and has
// no switch for it. Chrome ignores the call in ordinary tabs, so drop it here.
static void ignore_label(id tile, SEL selector, NSString *label) { (void)tile; (void)selector; (void)label; }

static napi_value initialize(napi_env env, napi_value exports) {
  (void)env;
  Method method = class_getInstanceMethod(NSDockTile.class, @selector(setBadgeLabel:));
  if (method) method_setImplementation(method, (IMP)ignore_label);
  return exports;
}
NAPI_MODULE(dock_badge, initialize)
