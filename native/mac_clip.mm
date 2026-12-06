// macOS AppKit / CoreAnimation compositor clipping helper for Electron WebContentsView.
// Built as a universal (arm64 + x86_64) Node-API addon with zero external Node headers.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <atomic>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

extern "C" {
typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;
typedef struct napi_threadsafe_function__* napi_threadsafe_function;
typedef int32_t napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);
typedef void (*napi_finalize)(napi_env env, void* finalize_data, void* finalize_hint);
typedef void (*napi_threadsafe_function_call_js)(napi_env env, napi_value js_callback, void* context, void* data);

typedef enum { napi_tsfn_nonblocking, napi_tsfn_blocking } napi_threadsafe_function_call_mode;
typedef enum { napi_tsfn_release, napi_tsfn_abort } napi_threadsafe_function_release_mode;

#define NAPI_AUTO_LENGTH ((size_t)-1)

napi_status napi_get_cb_info(napi_env env, napi_callback_info cbinfo, size_t* argc,
                             napi_value* argv, napi_value* this_arg, void** data);
napi_status napi_get_buffer_info(napi_env env, napi_value value, void** data, size_t* length);
napi_status napi_get_value_double(napi_env env, napi_value value, double* result);
napi_status napi_get_value_bool(napi_env env, napi_value value, bool* result);
napi_status napi_get_value_string_utf8(napi_env env, napi_value value, char* buf,
                                       size_t bufsize, size_t* result);
napi_status napi_get_array_length(napi_env env, napi_value value, uint32_t* result);
napi_status napi_create_object(napi_env env, napi_value* result);
napi_status napi_create_double(napi_env env, double value, napi_value* result);
napi_status napi_create_int32(napi_env env, int32_t value, napi_value* result);
napi_status napi_get_element(napi_env env, napi_value object, uint32_t index, napi_value* result);
napi_status napi_create_array_with_length(napi_env env, size_t length, napi_value* result);
napi_status napi_set_element(napi_env env, napi_value object, uint32_t index, napi_value value);
napi_status napi_create_string_utf8(napi_env env, const char* str, size_t length, napi_value* result);
napi_status napi_get_boolean(napi_env env, bool value, napi_value* result);
napi_status napi_get_undefined(napi_env env, napi_value* result);
napi_status napi_create_function(napi_env env, const char* utf8name, size_t length,
                                 napi_callback cb, void* data, napi_value* result);
napi_status napi_set_named_property(napi_env env, napi_value object, const char* utf8name,
                                    napi_value value);
napi_status napi_call_function(napi_env env, napi_value recv, napi_value func, size_t argc,
                               const napi_value* argv, napi_value* result);
napi_status napi_create_threadsafe_function(napi_env env, napi_value func, napi_value async_resource,
                                            napi_value async_resource_name, size_t max_queue_size,
                                            size_t initial_thread_count, void* thread_finalize_data,
                                            napi_finalize thread_finalize_cb, void* context,
                                            napi_threadsafe_function_call_js call_js_cb,
                                            napi_threadsafe_function* result);
napi_status napi_call_threadsafe_function(napi_threadsafe_function func, void* data,
                                          napi_threadsafe_function_call_mode is_blocking);
napi_status napi_release_threadsafe_function(napi_threadsafe_function func,
                                             napi_threadsafe_function_release_mode mode);
napi_status napi_unref_threadsafe_function(napi_env env, napi_threadsafe_function func);
napi_status napi_add_env_cleanup_hook(napi_env env, void (*fun)(void* arg), void* arg);
}

static void applyLayerMaskRect(CALayer* layer, CGRect maskRect) {
  if (!layer) return;
  [layer setMasksToBounds:YES];
  CALayer* mask = [layer mask];
  if (!mask || ![mask isKindOfClass:[CALayer class]]) {
    mask = [CALayer layer];
    [mask setBackgroundColor:[[NSColor blackColor] CGColor]];
    [layer setMask:mask];
  }
  if (!CGRectEqualToRect([mask frame], maskRect)) {
    [mask setFrame:maskRect];
  }
}

static void clearViewTooltipsRecursively(NSView* view) {
  if (!view) return;
  if ([view toolTip] != nil) {
    [view setToolTip:nil];
  }
  [view removeAllToolTips];
  for (NSView* sub in [view subviews]) {
    clearViewTooltipsRecursively(sub);
  }
}

@interface GBFMacClipContainerView : NSView
@property(nonatomic, copy) NSString* clipKey;
@property(nonatomic, assign) BOOL isHoleMode;
@property(nonatomic, assign) BOOL holeEnabled;
@property(nonatomic, assign) NSRect holeRect;
- (void)syncSublayerClipMasks;
@end

@implementation GBFMacClipContainerView
- (NSView*)hitTest:(NSPoint)point {
  if (self.isHoleMode) {
    if (self.holeEnabled && NSPointInRect(point, self.holeRect)) {
      clearViewTooltipsRecursively(self);
      return nil;
    }
    return [super hitTest:point];
  }
  if ([self isHidden] || !NSPointInRect(point, [self frame])) {
    return nil;
  }
  return [super hitTest:point];
}

- (void)layout {
  [super layout];
  if (!self.isHoleMode) {
    [self syncSublayerClipMasks];
  }
}

- (void)syncSublayerClipMasks {
  if (self.isHoleMode) return;
  NSRect wrapperRect = [self frame];
  CGFloat safeW = wrapperRect.size.width > 0 ? wrapperRect.size.width : 0;
  CGFloat safeH = wrapperRect.size.height > 0 ? wrapperRect.size.height : 0;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self setWantsLayer:YES];
  [self setClipsToBounds:YES];
  if ([self layer]) {
    [[self layer] setMasksToBounds:YES];
  }

  for (NSView* targetView in [self subviews]) {
    NSRect targetFrame = [targetView frame];
    CGRect clipInTarget = CGRectMake(
        wrapperRect.origin.x - targetFrame.origin.x,
        wrapperRect.origin.y - targetFrame.origin.y,
        safeW,
        safeH);

    [targetView setWantsLayer:YES];
    [targetView setClipsToBounds:YES];
    applyLayerMaskRect([targetView layer], clipInTarget);

    for (NSView* child in [targetView subviews]) {
      NSRect childFrame = [child frame];
      CGRect clipInChild = CGRectMake(
          clipInTarget.origin.x - childFrame.origin.x,
          clipInTarget.origin.y - childFrame.origin.y,
          clipInTarget.size.width,
          clipInTarget.size.height);
      [child setWantsLayer:YES];
      [child setClipsToBounds:YES];
      applyLayerMaskRect([child layer], clipInChild);
    }
  }
  [CATransaction commit];
}
@end

static NSView* resolveContentView(napi_env env, napi_value bufVal) {
  void* data = nullptr;
  size_t len = 0;
  if (napi_get_buffer_info(env, bufVal, &data, &len) != 0 || !data || len < sizeof(void*)) {
    return nil;
  }
  __unsafe_unretained NSView* root = *reinterpret_cast<NSView* __unsafe_unretained*>(data);
  if (!root) return nil;
  NSWindow* win = [root window];
  return win && [win contentView] ? [win contentView] : root;
}

static NSString* readUtf8String(napi_env env, napi_value val) {
  char buf[256];
  size_t written = 0;
  if (napi_get_value_string_utf8(env, val, buf, sizeof(buf), &written) != 0) {
    return @"";
  }
  return [NSString stringWithUTF8String:buf] ?: @"";
}

static GBFMacClipContainerView* findClipWrapper(NSView* top, NSString* clipKey) {
  for (NSView* sub in [top subviews]) {
    if ([sub isKindOfClass:[GBFMacClipContainerView class]]) {
      GBFMacClipContainerView* wrapper = (GBFMacClipContainerView*)sub;
      if ([[wrapper clipKey] isEqualToString:clipKey]) {
        return wrapper;
      }
    }
  }
  return nil;
}

// Finds mainWindow's full-bleed WebContentsViewCocoa so game clip wrappers stay
// immediately above the shell HTML renderer and strictly below sibling panels (e.g. Tarou).
static NSView* findMainShellWebContentsView(NSView* top) {
  NSRect topBounds = [top bounds];
  for (NSView* sub in [top subviews]) {
    if ([sub isKindOfClass:[GBFMacClipContainerView class]]) continue;
    if (![[sub className] isEqualToString:@"WebContentsViewCocoa"]) continue;
    NSRect f = [sub frame];
    if (f.origin.x == 0 && f.origin.y == 0 &&
        fabs(f.size.width - topBounds.size.width) <= 1.0 &&
        fabs(f.size.height - topBounds.size.height) <= 1.0) {
      return sub;
    }
  }
  return nil;
}

static void ensureWrapperZOrder(NSView* top, GBFMacClipContainerView* wrapper) {
  if (wrapper.isHoleMode) {
    // Keep main-shell above main-game (and above Chromium ViewsCompositorSuperview),
    // while strictly below any external sibling WebContentsViewCocoa (e.g. tarouSidePanelView).
    NSView* gameWrapper = findClipWrapper(top, @"main-game");
    NSView* anchor = gameWrapper ?: findMainShellWebContentsView(top);
    if (anchor) {
      NSArray<NSView*>* subviews = [top subviews];
      NSUInteger anchorIdx = [subviews indexOfObject:anchor];
      NSUInteger wrapperIdx = [subviews indexOfObject:wrapper];
      if (anchorIdx != NSNotFound && wrapperIdx != NSNotFound && wrapperIdx < anchorIdx) {
        [top addSubview:wrapper positioned:NSWindowAbove relativeTo:anchor];
      }
    }
    NSArray<NSView*>* subviewsAfter = [[top subviews] copy];
    NSUInteger wrapperIdxAfter = [subviewsAfter indexOfObject:wrapper];
    for (NSView* sub in subviewsAfter) {
      if (sub == wrapper || [sub isKindOfClass:[GBFMacClipContainerView class]]) continue;
      if (![[sub className] isEqualToString:@"WebContentsViewCocoa"]) continue;
      NSUInteger sibIdx = [subviewsAfter indexOfObject:sub];
      if (sibIdx != NSNotFound && wrapperIdxAfter != NSNotFound && sibIdx < wrapperIdxAfter) {
        [top addSubview:sub positioned:NSWindowAbove relativeTo:wrapper];
      }
    }
    return;
  }
  NSView* shellView = findMainShellWebContentsView(top);
  if (!shellView) {
    NSView* holeWrapper = findClipWrapper(top, @"main-shell");
    if (holeWrapper) {
      NSArray<NSView*>* subviews = [top subviews];
      NSUInteger holeIdx = [subviews indexOfObject:holeWrapper];
      NSUInteger wrapperIdx = [subviews indexOfObject:wrapper];
      if (holeIdx != NSNotFound && wrapperIdx != NSNotFound && wrapperIdx >= holeIdx) {
        [top addSubview:wrapper positioned:NSWindowBelow relativeTo:holeWrapper];
      }
    }
    return;
  }
  NSArray<NSView*>* subviews = [top subviews];
  NSUInteger shellIdx = [subviews indexOfObject:shellView];
  NSUInteger wrapperIdx = [subviews indexOfObject:wrapper];
  if (shellIdx == NSNotFound || wrapperIdx == NSNotFound) return;
  if (wrapperIdx != shellIdx + 1) {
    [top addSubview:wrapper positioned:NSWindowAbove relativeTo:shellView];
  }
}

static void applyWrapperGeometry(GBFMacClipContainerView* wrapper, NSView* top,
                                 double x, double y, double w, double h, bool visible) {
  NSRect topBounds = [top bounds];
  CGFloat topH = topBounds.size.height;
  CGFloat safeW = w > 0 ? (CGFloat)w : 0;
  CGFloat safeH = h > 0 ? (CGFloat)h : 0;
  CGFloat appkitY = topH - (CGFloat)y - safeH;
  NSRect rect = NSMakeRect((CGFloat)x, appkitY, safeW, safeH);

  if (wrapper.isHoleMode) {
    BOOL nextHoleEnabled = (visible && safeW > 0 && safeH > 0) ? YES : NO;
    BOOL holeChanged =
        (wrapper.holeEnabled != nextHoleEnabled) || !NSEqualRects(wrapper.holeRect, rect);
    wrapper.holeRect = rect;
    wrapper.holeEnabled = nextHoleEnabled;
    if (!NSEqualRects([wrapper frame], topBounds)) {
      [wrapper setFrame:topBounds];
    }
    if (!NSEqualRects([wrapper bounds], topBounds)) {
      [wrapper setBounds:topBounds];
    }
    [wrapper setHidden:NO];
    if (holeChanged && nextHoleEnabled) {
      clearViewTooltipsRecursively(wrapper);
    }
    return;
  }

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  if (!NSEqualRects([wrapper frame], rect)) {
    [wrapper setFrame:rect];
  }
  if (!NSEqualRects([wrapper bounds], rect)) {
    [wrapper setBounds:rect];
  }
  [wrapper setHidden:!visible];
  [wrapper syncSublayerClipMasks];
  [CATransaction commit];
}

static napi_value ListSubviewPointers(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  NSView* top = argc >= 1 ? resolveContentView(env, args[0]) : nil;
  if (!top) {
    napi_value empty;
    napi_create_array_with_length(env, 0, &empty);
    return empty;
  }
  NSArray<NSView*>* subviews = [top subviews];
  napi_value arr;
  napi_create_array_with_length(env, [subviews count], &arr);
  uint32_t idx = 0;
  for (NSView* sub in subviews) {
    char ptrStr[32];
    snprintf(ptrStr, sizeof(ptrStr), "%p", (__bridge const void*)sub);
    napi_value s;
    napi_create_string_utf8(env, ptrStr, NAPI_AUTO_LENGTH, &s);
    napi_set_element(env, arr, idx++, s);
  }
  return arr;
}

static napi_value WrapAddedSubview(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value args[9];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 8) return retFalse;

  NSView* top = resolveContentView(env, args[0]);
  if (!top) return retFalse;

  NSMutableSet<NSString*>* beforeSet = [NSMutableSet set];
  uint32_t arrLen = 0;
  if (napi_get_array_length(env, args[1], &arrLen) == 0) {
    for (uint32_t i = 0; i < arrLen; i++) {
      napi_value elem;
      if (napi_get_element(env, args[1], i, &elem) == 0) {
        [beforeSet addObject:readUtf8String(env, elem)];
      }
    }
  }

  NSString* clipKey = readUtf8String(env, args[2]);
  double x = 0, y = 0, w = 0, h = 0;
  bool visible = true;
  bool isHole = false;
  napi_get_value_double(env, args[3], &x);
  napi_get_value_double(env, args[4], &y);
  napi_get_value_double(env, args[5], &w);
  napi_get_value_double(env, args[6], &h);
  napi_get_value_bool(env, args[7], &visible);
  if (argc >= 9) {
    napi_get_value_bool(env, args[8], &isHole);
  }

  NSView* targetView = nil;
  for (NSView* sub in [top subviews]) {
    if ([sub isKindOfClass:[GBFMacClipContainerView class]]) continue;
    char ptrStr[32];
    snprintf(ptrStr, sizeof(ptrStr), "%p", (__bridge const void*)sub);
    NSString* key = [NSString stringWithUTF8String:ptrStr];
    if (!key || [beforeSet containsObject:key]) continue;
    if ([[sub className] isEqualToString:@"WebContentsViewCocoa"]) {
      targetView = sub;
      break;
    }
  }
  if (!targetView) return retFalse;

  GBFMacClipContainerView* existing = findClipWrapper(top, clipKey);
  if (existing) {
    [existing removeFromSuperview];
  }

  GBFMacClipContainerView* wrapper = [[GBFMacClipContainerView alloc] initWithFrame:NSZeroRect];
  wrapper.clipKey = clipKey;
  wrapper.isHoleMode = isHole ? YES : NO;
  if (!isHole) {
    [wrapper setWantsLayer:YES];
    [wrapper setClipsToBounds:YES];
  }

  [top addSubview:wrapper positioned:NSWindowAbove relativeTo:targetView];
  [targetView removeFromSuperview];
  [wrapper addSubview:targetView];
  ensureWrapperZOrder(top, wrapper);
  applyWrapperGeometry(wrapper, top, x, y, w, h, visible);

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value UpdateClipContainer(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 7) return retFalse;

  NSView* top = resolveContentView(env, args[0]);
  if (!top) return retFalse;

  NSString* clipKey = readUtf8String(env, args[1]);
  GBFMacClipContainerView* wrapper = findClipWrapper(top, clipKey);
  if (!wrapper) return retFalse;

  double x = 0, y = 0, w = 0, h = 0;
  bool visible = true;
  napi_get_value_double(env, args[2], &x);
  napi_get_value_double(env, args[3], &y);
  napi_get_value_double(env, args[4], &w);
  napi_get_value_double(env, args[5], &h);
  napi_get_value_bool(env, args[6], &visible);

  ensureWrapperZOrder(top, wrapper);
  applyWrapperGeometry(wrapper, top, x, y, w, h, visible);

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value RemoveClipContainer(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 2) return retFalse;

  NSView* top = resolveContentView(env, args[0]);
  if (!top) return retFalse;

  NSString* clipKey = readUtf8String(env, args[1]);
  GBFMacClipContainerView* wrapper = findClipWrapper(top, clipKey);
  if (!wrapper) return retFalse;

  [wrapper removeFromSuperview];

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static id gMouseMonitor = nil;
static napi_threadsafe_function gMouseTsfn = nullptr;
static std::atomic<bool> gMouseNotifyPending{false};

static void mouseMoveCallJs(napi_env env, napi_value js_cb, void* /*context*/, void* /*data*/) {
  if (!env || !js_cb) return;
  gMouseNotifyPending.store(false, std::memory_order_release);
  napi_value undef;
  napi_get_undefined(env, &undef);
  napi_call_function(env, undef, js_cb, 0, nullptr, nullptr);
}

static void stopMouseMonitorInternal() {
  if (gMouseMonitor) {
    [NSEvent removeMonitor:gMouseMonitor];
    gMouseMonitor = nil;
  }
  if (gMouseTsfn) {
    napi_release_threadsafe_function(gMouseTsfn, napi_tsfn_abort);
    gMouseTsfn = nullptr;
  }
  gMouseNotifyPending.store(false, std::memory_order_release);
}

@interface GBFMouseTrackingTarget : NSObject
@end

@implementation GBFMouseTrackingTarget
- (void)mouseMoved:(NSEvent*)event {
  (void)event;
}
- (void)mouseEntered:(NSEvent*)event {
  (void)event;
}
- (void)mouseExited:(NSEvent*)event {
  (void)event;
}
@end

static GBFMouseTrackingTarget* gTrackingTarget = nil;

static void ensureAlwaysActiveMouseTracking(NSWindow* win, bool accepts) {
  NSView* cv = [win contentView];
  if (!cv) return;
  for (NSTrackingArea* existing in [[cv trackingAreas] copy]) {
    if ([[existing owner] isKindOfClass:[GBFMouseTrackingTarget class]]) {
      [cv removeTrackingArea:existing];
    }
  }
  if (!accepts) return;
  if (!gTrackingTarget) {
    gTrackingTarget = [[GBFMouseTrackingTarget alloc] init];
  }
  NSTrackingAreaOptions opts =
      NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways |
      NSTrackingInVisibleRect;
  NSTrackingArea* area = [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                      options:opts
                                                        owner:gTrackingTarget
                                                     userInfo:nil];
  [cv addTrackingArea:area];
}

static NSWindow* resolveWindowFromBufferArg(napi_env env, napi_value arg) {
  void* data = nullptr;
  size_t len = 0;
  if (napi_get_buffer_info(env, arg, &data, &len) != 0 || !data || len < sizeof(void*)) {
    return nil;
  }
  __unsafe_unretained NSView* root = *reinterpret_cast<NSView* __unsafe_unretained*>(data);
  return root ? [root window] : nil;
}

static napi_value SetWindowAcceptsMouseMoved(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 2) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win) return retFalse;

  bool accepts = true;
  napi_get_value_bool(env, args[1], &accepts);
  [win setAcceptsMouseMovedEvents:(accepts ? YES : NO)];
  ensureAlwaysActiveMouseTracking(win, accepts);

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value SetWindowExcludedFromWindowsMenu(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 2) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win) return retFalse;

  bool excluded = true;
  napi_get_value_bool(env, args[1], &excluded);
  [win setExcludedFromWindowsMenu:(excluded ? YES : NO)];

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value StartMouseMoveMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 1) return retFalse;

  stopMouseMonitorInternal();

  napi_value resName;
  napi_create_string_utf8(env, "gbf_mac_mouse_monitor", NAPI_AUTO_LENGTH, &resName);
  if (napi_create_threadsafe_function(env, args[0], nullptr, resName, 1, 1, nullptr, nullptr, nullptr,
                                      mouseMoveCallJs, &gMouseTsfn) != 0 ||
      !gMouseTsfn) {
    gMouseTsfn = nullptr;
    return retFalse;
  }
  napi_unref_threadsafe_function(env, gMouseTsfn);

  NSEventMask mask = NSEventMaskMouseMoved | NSEventMaskMouseExited;
  gMouseMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                        handler:^NSEvent*(NSEvent* event) {
    if ([NSEvent pressedMouseButtons] != 0) {
      return event;
    }
    if (gMouseTsfn && !gMouseNotifyPending.exchange(true, std::memory_order_acq_rel)) {
      if (napi_call_threadsafe_function(gMouseTsfn, nullptr, napi_tsfn_nonblocking) != 0) {
        gMouseNotifyPending.store(false, std::memory_order_release);
      }
    }
    return event;
  }];
  if (!gMouseMonitor) {
    stopMouseMonitorInternal();
    return retFalse;
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static id gDragMonitor = nil;
static napi_threadsafe_function gDragTsfn = nullptr;
static std::atomic<bool> gDragMovePending{false};

static void mouseDragCallJs(napi_env env, napi_value js_cb, void* /*context*/, void* data) {
  bool isUp = data != nullptr;
  if (!isUp) {
    gDragMovePending.store(false, std::memory_order_release);
  }
  if (!env || !js_cb) return;
  napi_value undef, arg;
  napi_get_undefined(env, &undef);
  napi_get_boolean(env, isUp, &arg);
  napi_call_function(env, undef, js_cb, 1, &arg, nullptr);
}

static void stopMouseDragMonitorInternal() {
  if (gDragMonitor) {
    [NSEvent removeMonitor:gDragMonitor];
    gDragMonitor = nil;
  }
  if (gDragTsfn) {
    napi_release_threadsafe_function(gDragTsfn, napi_tsfn_abort);
    gDragTsfn = nullptr;
  }
  gDragMovePending.store(false, std::memory_order_release);
}

static void stopScrollSwipeMonitorInternal();

static void onEnvCleanup(void* /*arg*/) {
  stopMouseMonitorInternal();
  stopMouseDragMonitorInternal();
  stopScrollSwipeMonitorInternal();
}

static napi_value StopMouseMoveMonitor(napi_env env, napi_callback_info /*info*/) {
  stopMouseMonitorInternal();
  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value StartMouseDragMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 1) return retFalse;

  stopMouseDragMonitorInternal();

  napi_value resName;
  napi_create_string_utf8(env, "gbf_mac_drag_monitor", NAPI_AUTO_LENGTH, &resName);
  if (napi_create_threadsafe_function(env, args[0], nullptr, resName, 0, 1, nullptr, nullptr, nullptr,
                                      mouseDragCallJs, &gDragTsfn) != 0 ||
      !gDragTsfn) {
    gDragTsfn = nullptr;
    return retFalse;
  }
  napi_unref_threadsafe_function(env, gDragTsfn);

  NSEventMask mask = NSEventMaskLeftMouseDragged | NSEventMaskLeftMouseUp;
  gDragMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                        handler:^NSEvent*(NSEvent* event) {
    if (!gDragTsfn) return event;
    NSEventType type = [event type];
    if (type == NSEventTypeLeftMouseUp) {
      napi_call_threadsafe_function(gDragTsfn, reinterpret_cast<void*>(1), napi_tsfn_nonblocking);
      return event;
    }
    if (type == NSEventTypeLeftMouseDragged &&
        !gDragMovePending.exchange(true, std::memory_order_acq_rel)) {
      if (napi_call_threadsafe_function(gDragTsfn, nullptr, napi_tsfn_nonblocking) != 0) {
        gDragMovePending.store(false, std::memory_order_release);
      }
    }
    return event;
  }];
  if (!gDragMonitor) {
    stopMouseDragMonitorInternal();
    return retFalse;
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value StopMouseDragMonitor(napi_env env, napi_callback_info /*info*/) {
  stopMouseDragMonitorInternal();
  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

// --- Trackpad scroll-swipe monitor -------------------------------------------------
// Observes NSEventTypeScrollWheel phases and reports ONE summary per gesture to JS.
// It never consumes events (always `return event`) and never touches the WebContents,
// so the page keeps receiving its normal scroll input; whether a gesture should turn
// into "go back" is decided entirely in JS (see src/main/macTrackpadSwipeBack.ts).

struct GBFSwipeGestureEnd {
  double sumX;
  double sumY;
  int32_t samples;
  double durationMs;
  bool closedByMomentum;
  bool cancelled;
  int64_t windowNumber;
  bool hasLocation;
  double locationX;
  double locationY;
};

static id gSwipeMonitor = nil;
static napi_threadsafe_function gSwipeTsfn = nullptr;

// Accumulator state. Only touched from the AppKit main thread (monitor handler),
// except the reset in stopScrollSwipeMonitorInternal().
static bool gSwipeActive = false;
static double gSwipeSumX = 0.0;
static double gSwipeSumY = 0.0;
static int32_t gSwipeSamples = 0;
static double gSwipeStartTs = 0.0;
static double gSwipeLastTs = 0.0;
static int64_t gSwipeWindowNumber = 0;
static bool gSwipeHasLocation = false;
static double gSwipeLocX = 0.0;
static double gSwipeLocY = 0.0;

static void resetSwipeAccumulator() {
  gSwipeActive = false;
  gSwipeSumX = 0.0;
  gSwipeSumY = 0.0;
  gSwipeSamples = 0;
  gSwipeStartTs = 0.0;
  gSwipeLastTs = 0.0;
  gSwipeWindowNumber = 0;
  gSwipeHasLocation = false;
  gSwipeLocX = 0.0;
  gSwipeLocY = 0.0;
}

static void scrollSwipeCallJs(napi_env env, napi_value js_cb, void* /*context*/, void* data) {
  GBFSwipeGestureEnd* payload = static_cast<GBFSwipeGestureEnd*>(data);
  if (!payload) return;
  if (!env || !js_cb) {
    delete payload;
    return;
  }
  napi_value obj, value, undef;
  if (napi_create_object(env, &obj) != 0 || !obj) {
    delete payload;
    return;
  }
  if (napi_create_double(env, payload->sumX, &value) == 0) {
    napi_set_named_property(env, obj, "sumX", value);
  }
  if (napi_create_double(env, payload->sumY, &value) == 0) {
    napi_set_named_property(env, obj, "sumY", value);
  }
  if (napi_create_int32(env, payload->samples, &value) == 0) {
    napi_set_named_property(env, obj, "samples", value);
  }
  if (napi_create_double(env, payload->durationMs, &value) == 0) {
    napi_set_named_property(env, obj, "durationMs", value);
  }
  if (napi_get_boolean(env, payload->closedByMomentum, &value) == 0) {
    napi_set_named_property(env, obj, "closedByMomentum", value);
  }
  if (napi_get_boolean(env, payload->cancelled, &value) == 0) {
    napi_set_named_property(env, obj, "cancelled", value);
  }
  if (payload->windowNumber > 0 &&
      napi_create_double(env, static_cast<double>(payload->windowNumber), &value) == 0) {
    napi_set_named_property(env, obj, "windowNumber", value);
  }
  if (payload->hasLocation) {
    if (napi_create_double(env, payload->locationX, &value) == 0) {
      napi_set_named_property(env, obj, "locationX", value);
    }
    if (napi_create_double(env, payload->locationY, &value) == 0) {
      napi_set_named_property(env, obj, "locationY", value);
    }
  }
  napi_get_undefined(env, &undef);
  napi_call_function(env, undef, js_cb, 1, &obj, nullptr);
  delete payload;
}

static void emitSwipeGestureEnd(bool closedByMomentum, bool cancelled, double endTs) {
  if (gSwipeTsfn && gSwipeSamples > 0) {
    double effectiveEnd = (endTs >= gSwipeLastTs) ? endTs : gSwipeLastTs;
    GBFSwipeGestureEnd* payload = new GBFSwipeGestureEnd();
    payload->sumX = gSwipeSumX;
    payload->sumY = gSwipeSumY;
    payload->samples = gSwipeSamples;
    payload->durationMs =
        (effectiveEnd > gSwipeStartTs) ? (effectiveEnd - gSwipeStartTs) * 1000.0 : 0.0;
    payload->closedByMomentum = closedByMomentum;
    payload->cancelled = cancelled;
    payload->windowNumber = gSwipeWindowNumber;
    payload->hasLocation = gSwipeHasLocation;
    payload->locationX = gSwipeLocX;
    payload->locationY = gSwipeLocY;
    if (napi_call_threadsafe_function(gSwipeTsfn, payload, napi_tsfn_nonblocking) != 0) {
      delete payload;
    }
  }
  resetSwipeAccumulator();
}

static void stopScrollSwipeMonitorInternal() {
  if (gSwipeMonitor) {
    [NSEvent removeMonitor:gSwipeMonitor];
    gSwipeMonitor = nil;
  }
  if (gSwipeTsfn) {
    napi_release_threadsafe_function(gSwipeTsfn, napi_tsfn_abort);
    gSwipeTsfn = nullptr;
  }
  resetSwipeAccumulator();
}

static napi_value StartScrollSwipeMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 1) return retFalse;

  stopScrollSwipeMonitorInternal();

  napi_value resName;
  napi_create_string_utf8(env, "gbf_mac_scroll_swipe_monitor", NAPI_AUTO_LENGTH, &resName);
  if (napi_create_threadsafe_function(env, args[0], nullptr, resName, 0, 1, nullptr, nullptr, nullptr,
                                      scrollSwipeCallJs, &gSwipeTsfn) != 0 ||
      !gSwipeTsfn) {
    gSwipeTsfn = nullptr;
    return retFalse;
  }
  napi_unref_threadsafe_function(env, gSwipeTsfn);

  const NSEventModifierFlags kDisallowedModifiers =
      NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption |
      NSEventModifierFlagShift;

  gSwipeMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                                       handler:^NSEvent*(NSEvent* event) {
    if (!gSwipeTsfn) return event;

    // Inertial (momentum) events must neither count toward the gesture nor re-trigger
    // it: they arrive after the fingers are gone.
    NSEventPhase momentum = [event momentumPhase];
    if (momentum != NSEventPhaseNone) {
      if (momentum == NSEventPhaseBegan && gSwipeActive) {
        double nowTs = [event timestamp];
        if (gSwipeStartTs > 0.0 && nowTs >= gSwipeStartTs && (nowTs - gSwipeStartTs) <= 2.0) {
          emitSwipeGestureEnd(true, false, nowTs);
        } else {
          resetSwipeAccumulator();
        }
      }
      return event;
    }

    bool hasModifier = ([event modifierFlags] & kDisallowedModifiers) != 0;
    NSEventPhase phase = [event phase];
    if (phase == NSEventPhaseBegan) {
      if (hasModifier) {
        resetSwipeAccumulator();
        return event;
      }
      gSwipeActive = true;
      gSwipeStartTs = [event timestamp];
      gSwipeLastTs = gSwipeStartTs;
      NSWindow* evWin = [event window];
      gSwipeWindowNumber = evWin ? (int64_t)[evWin windowNumber] : (int64_t)[event windowNumber];
      NSView* cv = evWin ? [evWin contentView] : nil;
      if (cv) {
        NSPoint cvPt = [cv convertPoint:[event locationInWindow] fromView:nil];
        NSRect cvBounds = [cv bounds];
        gSwipeLocX = (double)cvPt.x;
        gSwipeLocY = [cv isFlipped] ? (double)cvPt.y : (double)(cvBounds.size.height - cvPt.y);
        gSwipeHasLocation = true;
      } else {
        gSwipeHasLocation = false;
        gSwipeLocX = 0.0;
        gSwipeLocY = 0.0;
      }
      double dx = [event scrollingDeltaX];
      double dy = [event scrollingDeltaY];
      if (dx != 0.0 || dy != 0.0) {
        gSwipeSumX = dx;
        gSwipeSumY = dy;
        gSwipeSamples = 1;
      } else {
        gSwipeSumX = 0.0;
        gSwipeSumY = 0.0;
        gSwipeSamples = 0;
      }
      return event;
    }
    if (!gSwipeActive) return event;
    if (hasModifier) {
      resetSwipeAccumulator();
      return event;
    }

    if (phase == NSEventPhaseChanged) {
      gSwipeSumX += [event scrollingDeltaX];
      gSwipeSumY += [event scrollingDeltaY];
      gSwipeSamples += 1;
      gSwipeLastTs = [event timestamp];
      return event;
    }
    if (phase == NSEventPhaseStationary) {
      gSwipeLastTs = [event timestamp];
      return event;
    }
    if (phase == NSEventPhaseEnded || phase == NSEventPhaseCancelled) {
      emitSwipeGestureEnd(false, phase == NSEventPhaseCancelled, [event timestamp]);
      return event;
    }
    return event;
  }];
  if (!gSwipeMonitor) {
    stopScrollSwipeMonitorInternal();
    return retFalse;
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value StopScrollSwipeMonitor(napi_env env, napi_callback_info /*info*/) {
  stopScrollSwipeMonitorInternal();
  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value GetWindowNumber(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  NSWindow* win = argc >= 1 ? resolveWindowFromBufferArg(env, args[0]) : nil;
  double num = win ? static_cast<double>([win windowNumber]) : 0.0;
  napi_value ret;
  napi_create_double(env, num, &ret);
  return ret;
}

static napi_value IsPrimaryMouseButtonPressed(napi_env env, napi_callback_info /*info*/) {
  bool pressed = ([NSEvent pressedMouseButtons] & 1) != 0;
  napi_value ret;
  napi_get_boolean(env, pressed, &ret);
  return ret;
}

extern "C" __attribute__((visibility("default"))) int32_t node_api_module_get_api_version_v1(void) {
  return 8;
}

extern "C" __attribute__((visibility("default"))) napi_value napi_register_module_v1(
    napi_env env, napi_value exports) {
  napi_value fnList, fnWrap, fnUpdate, fnRemove, fnAccMove, fnExclWinMenu, fnStartMon, fnStopMon,
      fnStartDrag, fnStopDrag, fnIsPrimaryPressed, fnStartSwipe, fnStopSwipe, fnGetWinNum;
  napi_create_function(env, "listSubviewPointers", NAPI_AUTO_LENGTH, ListSubviewPointers, nullptr, &fnList);
  napi_create_function(env, "wrapAddedSubview", NAPI_AUTO_LENGTH, WrapAddedSubview, nullptr, &fnWrap);
  napi_create_function(env, "updateClipContainer", NAPI_AUTO_LENGTH, UpdateClipContainer, nullptr, &fnUpdate);
  napi_create_function(env, "removeClipContainer", NAPI_AUTO_LENGTH, RemoveClipContainer, nullptr, &fnRemove);
  napi_create_function(env, "setWindowAcceptsMouseMoved", NAPI_AUTO_LENGTH, SetWindowAcceptsMouseMoved, nullptr, &fnAccMove);
  napi_create_function(env, "setWindowExcludedFromWindowsMenu", NAPI_AUTO_LENGTH, SetWindowExcludedFromWindowsMenu, nullptr, &fnExclWinMenu);
  napi_create_function(env, "startMouseMoveMonitor", NAPI_AUTO_LENGTH, StartMouseMoveMonitor, nullptr, &fnStartMon);
  napi_create_function(env, "stopMouseMoveMonitor", NAPI_AUTO_LENGTH, StopMouseMoveMonitor, nullptr, &fnStopMon);
  napi_create_function(env, "startMouseDragMonitor", NAPI_AUTO_LENGTH, StartMouseDragMonitor, nullptr, &fnStartDrag);
  napi_create_function(env, "stopMouseDragMonitor", NAPI_AUTO_LENGTH, StopMouseDragMonitor, nullptr, &fnStopDrag);
  napi_create_function(env, "isPrimaryMouseButtonPressed", NAPI_AUTO_LENGTH, IsPrimaryMouseButtonPressed, nullptr, &fnIsPrimaryPressed);
  napi_create_function(env, "startScrollSwipeMonitor", NAPI_AUTO_LENGTH, StartScrollSwipeMonitor, nullptr, &fnStartSwipe);
  napi_create_function(env, "stopScrollSwipeMonitor", NAPI_AUTO_LENGTH, StopScrollSwipeMonitor, nullptr, &fnStopSwipe);
  napi_create_function(env, "getWindowNumber", NAPI_AUTO_LENGTH, GetWindowNumber, nullptr, &fnGetWinNum);
  napi_set_named_property(env, exports, "listSubviewPointers", fnList);
  napi_set_named_property(env, exports, "wrapAddedSubview", fnWrap);
  napi_set_named_property(env, exports, "updateClipContainer", fnUpdate);
  napi_set_named_property(env, exports, "removeClipContainer", fnRemove);
  napi_set_named_property(env, exports, "setWindowAcceptsMouseMoved", fnAccMove);
  napi_set_named_property(env, exports, "setWindowExcludedFromWindowsMenu", fnExclWinMenu);
  napi_set_named_property(env, exports, "startMouseMoveMonitor", fnStartMon);
  napi_set_named_property(env, exports, "stopMouseMoveMonitor", fnStopMon);
  napi_set_named_property(env, exports, "startMouseDragMonitor", fnStartDrag);
  napi_set_named_property(env, exports, "stopMouseDragMonitor", fnStopDrag);
  napi_set_named_property(env, exports, "isPrimaryMouseButtonPressed", fnIsPrimaryPressed);
  napi_set_named_property(env, exports, "startScrollSwipeMonitor", fnStartSwipe);
  napi_set_named_property(env, exports, "stopScrollSwipeMonitor", fnStopSwipe);
  napi_set_named_property(env, exports, "getWindowNumber", fnGetWinNum);
  napi_add_env_cleanup_hook(env, onEnvCleanup, nullptr);
  return exports;
}
