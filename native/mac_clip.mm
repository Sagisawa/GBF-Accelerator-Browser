// macOS AppKit / CoreAnimation compositor clipping helper for Electron WebContentsView.
// Built as a universal (arm64 + x86_64) Node-API addon with zero external Node headers.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <atomic>
#include <cmath>
#include <dispatch/dispatch.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <unordered_map>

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
napi_status napi_get_value_int32(napi_env env, napi_value value, int32_t* result);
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
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(w) || !std::isfinite(h)) {
    return;
  }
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
  if (![NSThread isMainThread]) {
    napi_value empty;
    napi_create_array_with_length(env, 0, &empty);
    return empty;
  }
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
  if (argc < 8 || ![NSThread isMainThread]) return retFalse;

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
  if (napi_get_value_double(env, args[3], &x) != 0 ||
      napi_get_value_double(env, args[4], &y) != 0 ||
      napi_get_value_double(env, args[5], &w) != 0 ||
      napi_get_value_double(env, args[6], &h) != 0 ||
      !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(w) || !std::isfinite(h)) {
    return retFalse;
  }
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
  if (argc < 7 || ![NSThread isMainThread]) return retFalse;

  NSView* top = resolveContentView(env, args[0]);
  if (!top) return retFalse;

  NSString* clipKey = readUtf8String(env, args[1]);
  GBFMacClipContainerView* wrapper = findClipWrapper(top, clipKey);
  if (!wrapper) return retFalse;

  double x = 0, y = 0, w = 0, h = 0;
  bool visible = true;
  if (napi_get_value_double(env, args[2], &x) != 0 ||
      napi_get_value_double(env, args[3], &y) != 0 ||
      napi_get_value_double(env, args[4], &w) != 0 ||
      napi_get_value_double(env, args[5], &h) != 0 ||
      !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(w) || !std::isfinite(h)) {
    return retFalse;
  }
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
  if (argc < 2 || ![NSThread isMainThread]) return retFalse;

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

static id gLeftMouseDownMonitor = nil;
static id gLeftMouseResignObserver = nil;
static NSEvent* gLastLeftMouseDownEvent = nil;

static void ensureLeftMouseDownMonitor() {
  if (!gLeftMouseResignObserver) {
    gLeftMouseResignObserver = [[NSNotificationCenter defaultCenter]
        addObserverForName:NSApplicationDidResignActiveNotification
                    object:nil
                     queue:[NSOperationQueue mainQueue]
                usingBlock:^(NSNotification* note) {
                  (void)note;
                  gLastLeftMouseDownEvent = nil;
                }];
  }
  if (gLeftMouseDownMonitor) return;
  NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp;
  gLeftMouseDownMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                                handler:^NSEvent*(NSEvent* event) {
    NSEventType type = [event type];
    if (type == NSEventTypeLeftMouseDown) {
      gLastLeftMouseDownEvent = event;
    } else if (type == NSEventTypeLeftMouseUp) {
      gLastLeftMouseDownEvent = nil;
    }
    return event;
  }];
}

static void stopLeftMouseDownMonitorInternal() {
  if (gLeftMouseDownMonitor) {
    [NSEvent removeMonitor:gLeftMouseDownMonitor];
    gLeftMouseDownMonitor = nil;
  }
  if (gLeftMouseResignObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:gLeftMouseResignObserver];
    gLeftMouseResignObserver = nil;
  }
  gLastLeftMouseDownEvent = nil;
}

static napi_value SetWindowAcceptsMouseMoved(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 2 || ![NSThread isMainThread]) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win) return retFalse;

  bool accepts = true;
  napi_get_value_bool(env, args[1], &accepts);
  [win setAcceptsMouseMovedEvents:(accepts ? YES : NO)];
  ensureAlwaysActiveMouseTracking(win, accepts);
  ensureLeftMouseDownMonitor();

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

  ensureLeftMouseDownMonitor();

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
static void stopModifierGlideMonitorInternal();
static void stopDockChildPreDetachMonitorInternal();

static void onEnvCleanup(void* /*arg*/) {
  stopMouseMonitorInternal();
  stopMouseDragMonitorInternal();
  stopScrollSwipeMonitorInternal();
  stopModifierGlideMonitorInternal();
  stopLeftMouseDownMonitorInternal();
  stopDockChildPreDetachMonitorInternal();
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

  ensureLeftMouseDownMonitor();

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

struct GBFSwipeOverlayConfig {
  bool enabled;
  double x;
  double y;
  double width;
  double height;
  bool canGoBack;
  bool canGoForward;
  int32_t backDirectionSign;
  bool isDark;
};

static std::unordered_map<int64_t, GBFSwipeOverlayConfig> gSwipeOverlayConfigs;

@interface GBFSwipeIndicatorView : NSView
@property(nonatomic, strong) CALayer* discLayer;
@property(nonatomic, strong) CAShapeLayer* arrowLayer;
@property(nonatomic, assign) BOOL currentIsLeft;
@property(nonatomic, assign) BOOL hasArrowPath;
@property(nonatomic, assign) uint64_t dismissGeneration;
- (void)updateForSide:(BOOL)isLeftSide progress:(double)progress armed:(BOOL)armed isDark:(BOOL)isDark;
- (void)dismissTriggered:(BOOL)triggered;
- (void)hideImmediately;
@end

@implementation GBFSwipeIndicatorView
- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (self) {
    [self setWantsLayer:YES];
    [self setClipsToBounds:YES];
    if ([self layer]) {
      [[self layer] setMasksToBounds:YES];
    }
    [self setHidden:YES];

    CALayer* disc = [CALayer layer];
    [disc setBounds:CGRectMake(0, 0, 124, 124)];
    [disc setCornerRadius:62.0];
    [disc setBorderWidth:1.0];
    [disc setShadowOpacity:0.0f];
    [disc setOpacity:0.0f];

    CAShapeLayer* arrow = [CAShapeLayer layer];
    [arrow setBounds:CGRectMake(0, 0, 32, 32)];
    [arrow setPosition:CGPointMake(96.0, 62.0)];
    [arrow setFillColor:nil];
    [arrow setStrokeColor:[[NSColor whiteColor] CGColor]];
    [arrow setLineWidth:2.4];
    [arrow setLineCap:kCALineCapRound];
    [arrow setLineJoin:kCALineJoinRound];

    [disc addSublayer:arrow];
    [[self layer] addSublayer:disc];
    _discLayer = disc;
    _arrowLayer = arrow;
    _currentIsLeft = YES;
    _hasArrowPath = NO;
    _dismissGeneration = 0;
  }
  return self;
}

- (NSView*)hitTest:(NSPoint)point {
  (void)point;
  return nil;
}

- (void)applyArrowPathForLeft:(BOOL)isLeft {
  CGMutablePathRef path = CGPathCreateMutable();
  if (isLeft) {
    CGPathMoveToPoint(path, nullptr, 25.0, 16.0);
    CGPathAddLineToPoint(path, nullptr, 7.0, 16.0);
    CGPathMoveToPoint(path, nullptr, 14.0, 23.0);
    CGPathAddLineToPoint(path, nullptr, 7.0, 16.0);
    CGPathAddLineToPoint(path, nullptr, 14.0, 9.0);
  } else {
    CGPathMoveToPoint(path, nullptr, 7.0, 16.0);
    CGPathAddLineToPoint(path, nullptr, 25.0, 16.0);
    CGPathMoveToPoint(path, nullptr, 18.0, 23.0);
    CGPathAddLineToPoint(path, nullptr, 25.0, 16.0);
    CGPathAddLineToPoint(path, nullptr, 18.0, 9.0);
  }
  [self.arrowLayer setPath:path];
  CGPathRelease(path);
}

- (void)updateForSide:(BOOL)isLeftSide progress:(double)progress armed:(BOOL)armed isDark:(BOOL)isDark {
  self.dismissGeneration += 1;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];

  [self.discLayer removeAllAnimations];
  [self.arrowLayer removeAllAnimations];

  CGFloat scale = [self window] ? [[self window] backingScaleFactor] : 2.0;
  if (scale > 0.0) {
    [self.discLayer setContentsScale:scale];
    [self.arrowLayer setContentsScale:scale];
  }

  if (!self.hasArrowPath || self.currentIsLeft != isLeftSide) {
    [self applyArrowPathForLeft:isLeftSide];
    [self.arrowLayer setPosition:CGPointMake(isLeftSide ? 96.0 : 28.0, 62.0)];
    self.currentIsLeft = isLeftSide;
    self.hasArrowPath = YES;
  }

  NSRect b = [self bounds];
  double p = progress > 0.0 ? progress : 0.0;
  double pClamped = p > 1.0 ? 1.0 : p;
  double protrusion = (p <= 1.0)
                          ? (p * 56.0)
                          : (56.0 + 12.0 * (1.0 - std::exp(-(p - 1.0) * 1.2)));
  CGFloat posX = isLeftSide
                     ? (CGFloat)(-62.0 + protrusion)
                     : (CGFloat)(b.size.width + 62.0 - protrusion);
  CGFloat posY = b.size.height * 0.5;
  [self.discLayer setPosition:CGPointMake(posX, posY)];
  [self.discLayer setTransform:CATransform3DIdentity];
  [self.discLayer setOpacity:1.0f];

  NSColor* fillColor = nil;
  NSColor* borderColor = nil;
  if (armed) {
    fillColor = isDark
                    ? [NSColor colorWithSRGBRed:0.165 green:0.184 blue:0.220 alpha:0.80]
                    : [NSColor colorWithSRGBRed:0.0 green:0.0 blue:0.0 alpha:0.62];
  } else {
    CGFloat alpha = isDark ? (CGFloat)(0.28 + 0.34 * pClamped) : (CGFloat)(0.18 + 0.28 * pClamped);
    fillColor = isDark
                    ? [NSColor colorWithSRGBRed:0.149 green:0.165 blue:0.196 alpha:alpha]
                    : [NSColor colorWithSRGBRed:0.0 green:0.0 blue:0.0 alpha:alpha];
  }
  borderColor = isDark
                    ? [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.14]
                    : [NSColor clearColor];

  [self.discLayer setBackgroundColor:[fillColor CGColor]];
  [self.discLayer setBorderColor:[borderColor CGColor]];
  [self.arrowLayer setStrokeColor:[[NSColor whiteColor] CGColor]];
  [self.arrowLayer setOpacity:(armed ? 1.0f : (float)(0.45 + 0.40 * pClamped))];

  [self setHidden:NO];
  [CATransaction commit];
}

- (void)dismissTriggered:(BOOL)triggered {
  if ([self isHidden]) return;
  self.dismissGeneration += 1;
  uint64_t gen = self.dismissGeneration;
  __weak GBFSwipeIndicatorView* weakSelf = self;

  [CATransaction begin];
  [CATransaction setAnimationDuration:(triggered ? 0.22 : 0.18)];
  [CATransaction setAnimationTimingFunction:
      [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut]];
  [CATransaction setCompletionBlock:^{
    GBFSwipeIndicatorView* strongSelf = weakSelf;
    if (strongSelf && strongSelf.dismissGeneration == gen) {
      [strongSelf setHidden:YES];
    }
  }];

  [self.discLayer setOpacity:0.0f];
  if (!triggered) {
    NSRect b = [self bounds];
    CGFloat offX = self.currentIsLeft ? -62.0 : (b.size.width + 62.0);
    CGPoint p = [self.discLayer position];
    [self.discLayer setPosition:CGPointMake(offX, p.y)];
  }
  [CATransaction commit];
}

- (void)hideImmediately {
  self.dismissGeneration += 1;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self.discLayer removeAllAnimations];
  [self.arrowLayer removeAllAnimations];
  [self setHidden:YES];
  [CATransaction commit];
}
@end

static GBFSwipeIndicatorView* findSwipeIndicatorView(NSView* contentView) {
  if (!contentView) return nil;
  for (NSView* sub in [contentView subviews]) {
    if ([sub isKindOfClass:[GBFSwipeIndicatorView class]]) {
      return (GBFSwipeIndicatorView*)sub;
    }
  }
  return nil;
}

static void removeSwipeIndicatorView(NSView* contentView) {
  if (!contentView) return;
  for (NSView* sub in [[contentView subviews] copy]) {
    if ([sub isKindOfClass:[GBFSwipeIndicatorView class]]) {
      [(GBFSwipeIndicatorView*)sub hideImmediately];
      [sub removeFromSuperview];
    }
  }
}

static GBFSwipeIndicatorView* ensureSwipeIndicatorView(
    NSView* contentView, const GBFSwipeOverlayConfig& cfg) {
  if (!contentView || cfg.width <= 0.0 || cfg.height <= 0.0) return nil;
  NSRect topBounds = [contentView bounds];
  CGFloat safeW = (CGFloat)cfg.width;
  CGFloat safeH = (CGFloat)cfg.height;
  CGFloat appkitY = topBounds.size.height - (CGFloat)cfg.y - safeH;
  NSRect rect = NSMakeRect((CGFloat)cfg.x, appkitY, safeW, safeH);

  GBFSwipeIndicatorView* view = findSwipeIndicatorView(contentView);
  if (!view) {
    view = [[GBFSwipeIndicatorView alloc] initWithFrame:rect];
    [contentView addSubview:view positioned:NSWindowAbove relativeTo:nil];
  } else {
    if (!NSEqualRects([view frame], rect)) {
      [view setFrame:rect];
    }
    if ([[contentView subviews] lastObject] != view) {
      [contentView addSubview:view positioned:NSWindowAbove relativeTo:nil];
    }
  }
  return view;
}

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

// Live indicator tracking (AppKit main thread only).
static bool gSwipeIndicatorActive = false;
static bool gSwipeIndicatorArmed = false;
static int64_t gSwipeIndicatorWinNum = 0;
static std::unordered_map<int64_t, double> gLastSwipeTriggerTsByWin;

static void dismissActiveSwipeIndicator(NSWindow* eventWindow, bool triggered, double endTs) {
  if (!gSwipeIndicatorActive) return;
  bool shouldRecordCooldown = triggered && gSwipeIndicatorArmed;
  if (shouldRecordCooldown && gSwipeIndicatorWinNum > 0) {
    gLastSwipeTriggerTsByWin[gSwipeIndicatorWinNum] = endTs;
  }
  NSWindow* targetWin = eventWindow;
  if (gSwipeIndicatorWinNum > 0 && NSApp &&
      (!targetWin || static_cast<int64_t>([targetWin windowNumber]) != gSwipeIndicatorWinNum)) {
    targetWin = [NSApp windowWithWindowNumber:gSwipeIndicatorWinNum];
  }
  GBFSwipeIndicatorView* indicator =
      targetWin ? findSwipeIndicatorView([targetWin contentView]) : nil;
  if (indicator) {
    [indicator dismissTriggered:triggered];
  }
  gSwipeIndicatorActive = false;
  gSwipeIndicatorArmed = false;
  gSwipeIndicatorWinNum = 0;
}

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

static void emitSwipeGestureEnd(NSWindow* eventWindow, bool closedByMomentum, bool cancelled, double endTs) {
  double effectiveEnd = (endTs >= gSwipeLastTs) ? endTs : gSwipeLastTs;
  double durationMs =
      (effectiveEnd > gSwipeStartTs) ? (effectiveEnd - gSwipeStartTs) * 1000.0 : 0.0;
  bool triggered = !cancelled && gSwipeIndicatorArmed && (durationMs <= 500.0);
  dismissActiveSwipeIndicator(eventWindow, triggered, effectiveEnd);

  if (gSwipeTsfn && gSwipeSamples > 0) {
    GBFSwipeGestureEnd* payload = new GBFSwipeGestureEnd();
    payload->sumX = gSwipeSumX;
    payload->sumY = gSwipeSumY;
    payload->samples = gSwipeSamples;
    payload->durationMs = durationMs;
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
  gSwipeOverlayConfigs.clear();
  gSwipeIndicatorActive = false;
  gSwipeIndicatorArmed = false;
  gSwipeIndicatorWinNum = 0;
  gLastSwipeTriggerTsByWin.clear();
  if (NSApp) {
    for (NSWindow* win in [NSApp windows]) {
      removeSwipeIndicatorView([win contentView]);
    }
  }
  resetSwipeAccumulator();
}

static void updateSwipeIndicatorFromCurrentState(NSWindow* eventWindow, double nowTs) {
  if (gSwipeWindowNumber <= 0 || !eventWindow) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }
  auto it = gSwipeOverlayConfigs.find(gSwipeWindowNumber);
  if (it == gSwipeOverlayConfigs.end() || !it->second.enabled) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }
  const GBFSwipeOverlayConfig& cfg = it->second;
  if (![NSEvent isSwipeTrackingFromScrollEventsEnabled] || ![eventWindow isKeyWindow]) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }
  if (!gSwipeHasLocation ||
      gSwipeLocX < cfg.x || gSwipeLocX >= cfg.x + cfg.width ||
      gSwipeLocY < cfg.y || gSwipeLocY >= cfg.y + cfg.height) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }
  auto trigIt = gLastSwipeTriggerTsByWin.find(gSwipeWindowNumber);
  if (trigIt != gLastSwipeTriggerTsByWin.end() && nowTs >= trigIt->second &&
      (nowTs - trigIt->second) < 0.6) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }

  double absX = std::fabs(gSwipeSumX);
  double absY = std::fabs(gSwipeSumY);
  double durationMs = (nowTs > gSwipeStartTs) ? (nowTs - gSwipeStartTs) * 1000.0 : 0.0;
  if (durationMs > 500.0) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }

  bool horizontallyLocked = (gSwipeSamples >= 2 && absX >= 6.0 && absX >= absY * 1.6);
  if (!horizontallyLocked) {
    if (gSwipeIndicatorActive && (absX < 6.0 || absX < absY * 1.3)) {
      dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    }
    return;
  }

  bool wantsBack = (gSwipeSumX * static_cast<double>(cfg.backDirectionSign)) > 0.0;
  bool canStep = wantsBack ? cfg.canGoBack : cfg.canGoForward;
  if (!canStep) {
    if (gSwipeIndicatorActive) dismissActiveSwipeIndicator(eventWindow, false, nowTs);
    return;
  }

  double progress = (absX - 6.0) / 44.0;
  bool armed = (absX >= 50.0 && gSwipeSamples >= 3);
  GBFSwipeIndicatorView* indicator = ensureSwipeIndicatorView([eventWindow contentView], cfg);
  if (!indicator) return;

  [indicator updateForSide:(wantsBack ? YES : NO) progress:progress armed:(armed ? YES : NO) isDark:(cfg.isDark ? YES : NO)];
  gSwipeIndicatorActive = true;
  gSwipeIndicatorArmed = armed;
  gSwipeIndicatorWinNum = gSwipeWindowNumber;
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
          emitSwipeGestureEnd([event window], true, false, nowTs);
        } else {
          dismissActiveSwipeIndicator([event window], false, nowTs);
          resetSwipeAccumulator();
        }
      }
      return event;
    }

    bool hasModifier = ([event modifierFlags] & kDisallowedModifiers) != 0;
    NSEventPhase phase = [event phase];
    if (phase == NSEventPhaseBegan) {
      if (hasModifier) {
        dismissActiveSwipeIndicator([event window], false, [event timestamp]);
        resetSwipeAccumulator();
        return event;
      }
      if (gSwipeIndicatorActive) {
        dismissActiveSwipeIndicator([event window], false, [event timestamp]);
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
      dismissActiveSwipeIndicator([event window], false, [event timestamp]);
      resetSwipeAccumulator();
      return event;
    }

    if (phase == NSEventPhaseChanged) {
      gSwipeSumX += [event scrollingDeltaX];
      gSwipeSumY += [event scrollingDeltaY];
      gSwipeSamples += 1;
      gSwipeLastTs = [event timestamp];
      updateSwipeIndicatorFromCurrentState([event window], gSwipeLastTs);
      return event;
    }
    if (phase == NSEventPhaseStationary) {
      gSwipeLastTs = [event timestamp];
      if (gSwipeIndicatorActive) {
        updateSwipeIndicatorFromCurrentState([event window], gSwipeLastTs);
      }
      return event;
    }
    if (phase == NSEventPhaseEnded || phase == NSEventPhaseCancelled) {
      emitSwipeGestureEnd([event window], false, phase == NSEventPhaseCancelled, [event timestamp]);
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

static napi_value SyncSwipeOverlayState(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value args[10];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 10 || ![NSThread isMainThread]) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win) return retFalse;
  int64_t winNum = static_cast<int64_t>([win windowNumber]);
  if (winNum <= 0) return retFalse;

  bool enabled = false;
  double x = 0, y = 0, width = 0, height = 0;
  bool canGoBack = false, canGoForward = false, isDark = true;
  double dirSign = 1.0;

  napi_get_value_bool(env, args[1], &enabled);
  if (napi_get_value_double(env, args[2], &x) != 0 ||
      napi_get_value_double(env, args[3], &y) != 0 ||
      napi_get_value_double(env, args[4], &width) != 0 ||
      napi_get_value_double(env, args[5], &height) != 0 ||
      napi_get_value_double(env, args[8], &dirSign) != 0 ||
      !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) ||
      !std::isfinite(height) || !std::isfinite(dirSign)) {
    return retFalse;
  }
  napi_get_value_bool(env, args[6], &canGoBack);
  napi_get_value_bool(env, args[7], &canGoForward);
  napi_get_value_bool(env, args[9], &isDark);

  if (!enabled || width <= 0.0 || height <= 0.0) {
    gSwipeOverlayConfigs.erase(winNum);
    gLastSwipeTriggerTsByWin.erase(winNum);
    if (gSwipeIndicatorWinNum == winNum) {
      gSwipeIndicatorActive = false;
      gSwipeIndicatorArmed = false;
      gSwipeIndicatorWinNum = 0;
    }
    removeSwipeIndicatorView([win contentView]);
  } else {
    GBFSwipeOverlayConfig cfg;
    cfg.enabled = true;
    cfg.x = x;
    cfg.y = y;
    cfg.width = width;
    cfg.height = height;
    cfg.canGoBack = canGoBack;
    cfg.canGoForward = canGoForward;
    cfg.backDirectionSign = (dirSign < 0.0) ? -1 : 1;
    cfg.isDark = isDark;
    gSwipeOverlayConfigs[winNum] = cfg;

    GBFSwipeIndicatorView* existing = findSwipeIndicatorView([win contentView]);
    if (existing) {
      NSView* cv = [win contentView];
      NSRect topBounds = [cv bounds];
      CGFloat appkitY = topBounds.size.height - (CGFloat)cfg.y - (CGFloat)cfg.height;
      NSRect nextFrame = NSMakeRect((CGFloat)cfg.x, appkitY, (CGFloat)cfg.width, (CGFloat)cfg.height);
      if (!NSEqualRects([existing frame], nextFrame)) {
        [existing setFrame:nextFrame];
      }
    }
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value RemoveSwipeOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 1 || ![NSThread isMainThread]) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  int64_t winNum = win ? static_cast<int64_t>([win windowNumber]) : 0;
  if (winNum <= 0 && argc >= 2) {
    double fallbackNum = 0.0;
    if (napi_get_value_double(env, args[1], &fallbackNum) == 0 && fallbackNum > 0.0) {
      winNum = static_cast<int64_t>(fallbackNum);
    }
  }
  if (winNum <= 0 && !win) return retFalse;

  if (winNum > 0) {
    gSwipeOverlayConfigs.erase(winNum);
    gLastSwipeTriggerTsByWin.erase(winNum);
    if (gSwipeIndicatorWinNum == winNum) {
      gSwipeIndicatorActive = false;
      gSwipeIndicatorArmed = false;
      gSwipeIndicatorWinNum = 0;
    }
    if (!win && NSApp) {
      win = [NSApp windowWithWindowNumber:winNum];
    }
  }
  if (win) {
    removeSwipeIndicatorView([win contentView]);
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

// --- Modifier + trackpad glide monitor ------------------------------------------
// Reports "target modifier held alone and the pointer is gliding" boundaries to JS:
// down / move / up / cancel. Observation only — every path returns the event
// unchanged, so typing, clicks, wheel scrolling and the macOS context menu behave
// exactly as before. Whether a glide becomes a gesture is decided in
// src/main/macModifierGesture.ts; the native layer only reports the boundaries.

enum : int32_t {
  kGlidePhaseDown = 1,
  kGlidePhaseMove = 2,
  kGlidePhaseUp = 3,
  kGlidePhaseCancel = 4,
};

struct GBFModifierGlideEvent {
  int32_t phase;
  int64_t windowNumber;
};

static id gGlideMonitor = nil;
static id gGlideResignObserver = nil;
static id gGlideActivateObserver = nil;
static napi_threadsafe_function gGlideTsfn = nullptr;
// 1 = Option (⌥), 2 = Control (⌃). 0 means "no monitor".
static int32_t gGlideModifierKey = 0;
static bool gGlideActive = false;
// Set when a sibling modifier is down or a glide was aborted while modifiers are still
// held; the next glide may only arm again after every relevant modifier is released.
// Without it, releasing Cmd a few ms before Option (Cmd+Option+I) — or a stray Caps
// Lock/Fn flip after an aborted glide — would re-arm a fresh Option-only glide.
static bool gGlideWaitForRelease = false;
static double gGlideLastMoveTs = 0.0;

static const NSEventModifierFlags kGlideRelevantModifiers =
    NSEventModifierFlagCommand | NSEventModifierFlagShift | NSEventModifierFlagOption |
    NSEventModifierFlagControl;

static NSEventModifierFlags glideTargetFlag() {
  return gGlideModifierKey == 2 ? NSEventModifierFlagControl : NSEventModifierFlagOption;
}

// The target modifier alone: any other modifier (Cmd/Shift, or the sibling of
// Option/Control) disqualifies the hold, which is how "Ctrl+click" and "Option+Cmd"
// style combos always win over a glide.
static bool isOnlyTargetModifierHeld(NSEventModifierFlags flags) {
  return (flags & kGlideRelevantModifiers) == glideTargetFlag();
}

static void glideCallJs(napi_env env, napi_value js_cb, void* /*context*/, void* data) {
  GBFModifierGlideEvent* payload = static_cast<GBFModifierGlideEvent*>(data);
  if (!payload) return;
  if (!env || !js_cb) {
    delete payload;
    return;
  }
  const char* phaseName = "cancel";
  switch (payload->phase) {
    case kGlidePhaseDown:
      phaseName = "down";
      break;
    case kGlidePhaseMove:
      phaseName = "move";
      break;
    case kGlidePhaseUp:
      phaseName = "up";
      break;
    default:
      break;
  }
  napi_value obj, value, phaseVal, undef;
  if (napi_create_object(env, &obj) != 0 || !obj) {
    delete payload;
    return;
  }
  if (napi_create_string_utf8(env, phaseName, NAPI_AUTO_LENGTH, &phaseVal) == 0) {
    napi_set_named_property(env, obj, "phase", phaseVal);
  }
  if (payload->windowNumber > 0 &&
      napi_create_double(env, static_cast<double>(payload->windowNumber), &value) == 0) {
    napi_set_named_property(env, obj, "windowNumber", value);
  }
  napi_get_undefined(env, &undef);
  napi_call_function(env, undef, js_cb, 1, &obj, nullptr);
  delete payload;
}

static void emitModifierGlide(int32_t phase, NSWindow* win) {
  if (!gGlideTsfn) return;
  GBFModifierGlideEvent* payload = new GBFModifierGlideEvent();
  payload->phase = phase;
  payload->windowNumber = win ? static_cast<int64_t>([win windowNumber]) : 0;
  if (napi_call_threadsafe_function(gGlideTsfn, payload, napi_tsfn_nonblocking) != 0) {
    delete payload;
  }
}

static NSWindow* glideEventWindow(NSEvent* event) {
  NSWindow* win = [event window];
  if (win) return win;
  return NSApp ? [NSApp keyWindow] : nil;
}

static void abortModifierGlide() {
  // Stay disarmed until the user lets go of every modifier: the key/click that aborted
  // the glide usually leaves Option/Control still held.
  if (([NSEvent modifierFlags] & kGlideRelevantModifiers) != 0) {
    gGlideWaitForRelease = true;
  }
  if (!gGlideActive) return;
  gGlideActive = false;
  emitModifierGlide(kGlidePhaseCancel, NSApp ? [NSApp keyWindow] : nil);
}

static void stopModifierGlideMonitorInternal() {
  if (gGlideMonitor) {
    [NSEvent removeMonitor:gGlideMonitor];
    gGlideMonitor = nil;
  }
  if (gGlideResignObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:gGlideResignObserver];
    gGlideResignObserver = nil;
  }
  if (gGlideActivateObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:gGlideActivateObserver];
    gGlideActivateObserver = nil;
  }
  if (gGlideTsfn) {
    napi_release_threadsafe_function(gGlideTsfn, napi_tsfn_abort);
    gGlideTsfn = nullptr;
  }
  gGlideActive = false;
  gGlideWaitForRelease = false;
  gGlideLastMoveTs = 0.0;
  gGlideModifierKey = 0;
}

static napi_value StartModifierGlideMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 2) return retFalse;

  int32_t modifierKey = 0;
  if (napi_get_value_int32(env, args[0], &modifierKey) != 0) return retFalse;
  if (modifierKey != 1 && modifierKey != 2) return retFalse;

  stopModifierGlideMonitorInternal();
  gGlideModifierKey = modifierKey;

  napi_value resName;
  napi_create_string_utf8(env, "gbf_mac_modifier_glide_monitor", NAPI_AUTO_LENGTH, &resName);
  if (napi_create_threadsafe_function(env, args[1], nullptr, resName, 0, 1, nullptr, nullptr, nullptr,
                                      glideCallJs, &gGlideTsfn) != 0 ||
      !gGlideTsfn) {
    gGlideTsfn = nullptr;
    gGlideModifierKey = 0;
    return retFalse;
  }
  napi_unref_threadsafe_function(env, gGlideTsfn);

  NSEventMask mask = NSEventMaskFlagsChanged | NSEventMaskMouseMoved | NSEventMaskKeyDown |
                     NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown |
                     NSEventMaskOtherMouseDown | NSEventMaskScrollWheel;
  gGlideMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                       handler:^NSEvent*(NSEvent* event) {
    NSEventType type = [event type];

    if (type == NSEventTypeFlagsChanged) {
      NSEventModifierFlags flags =
          [event modifierFlags] & NSEventModifierFlagDeviceIndependentFlagsMask;
      bool onlyTarget = isOnlyTargetModifierHeld(flags);
      bool anyMouseDown = [NSEvent pressedMouseButtons] != 0;
      if (!gGlideActive) {
        if ((flags & kGlideRelevantModifiers) == 0) {
          // Everything released: a fresh hold may arm again.
          gGlideWaitForRelease = false;
        } else if (!onlyTarget) {
          // Sibling/extra modifier down: the user is composing a shortcut, so the
          // eventual "Option-only" moment after releasing Cmd must not arm.
          gGlideWaitForRelease = true;
        }
        if (!gGlideWaitForRelease && onlyTarget && !anyMouseDown) {
          gGlideActive = true;
          gGlideLastMoveTs = [event timestamp];
          emitModifierGlide(kGlidePhaseDown, glideEventWindow(event));
        }
        return event;
      }
      // Unrelated flag flips (Caps Lock, Fn) must not end an active glide.
      if (onlyTarget && !anyMouseDown) return event;
      bool targetStillHeld = (flags & glideTargetFlag()) != 0;
      gGlideActive = false;
      // Keep the monitor disarmed until every modifier is released, otherwise the
      // remaining hold could immediately restart a glide after this cancel.
      gGlideWaitForRelease = (flags & kGlideRelevantModifiers) != 0;
      emitModifierGlide(targetStillHeld ? kGlidePhaseCancel : kGlidePhaseUp,
                        glideEventWindow(event));
      return event;
    }

    if (!gGlideActive) return event;

    if (type == NSEventTypeMouseMoved) {
      if ([NSEvent pressedMouseButtons] != 0) {
        abortModifierGlide();
        return event;
      }
      double now = [event timestamp];
      // ~100Hz ceiling. Dropping intermediate samples is safe: JS reads the live
      // cursor position on each move, so only trail smoothness is affected.
      if (now - gGlideLastMoveTs < 0.010) return event;
      gGlideLastMoveTs = now;
      emitModifierGlide(kGlidePhaseMove, glideEventWindow(event));
      return event;
    }

    // Any ordinary key, any mouse button (incl. Ctrl+click), or a wheel scroll
    // aborts the glide but is never consumed.
    if (type == NSEventTypeKeyDown || type == NSEventTypeLeftMouseDown ||
        type == NSEventTypeRightMouseDown || type == NSEventTypeOtherMouseDown ||
        type == NSEventTypeScrollWheel) {
      abortModifierGlide();
      return event;
    }
    return event;
  }];
  if (!gGlideMonitor) {
    stopModifierGlideMonitorInternal();
    return retFalse;
  }

  gGlideResignObserver = [[NSNotificationCenter defaultCenter]
      addObserverForName:NSApplicationDidResignActiveNotification
                  object:nil
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(NSNotification* note) {
                (void)note;
                abortModifierGlide();
              }];
  // Coming back to the app always starts from a clean slate, but not necessarily armed:
  // if the user returns with Cmd+Option still down (Cmd+Option+Tab), the glide must stay
  // disarmed until those keys are released. No modifiers held → armable again.
  gGlideActivateObserver = [[NSNotificationCenter defaultCenter]
      addObserverForName:NSApplicationDidBecomeActiveNotification
                  object:nil
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(NSNotification* note) {
                (void)note;
                gGlideActive = false;
                gGlideWaitForRelease =
                    ([NSEvent modifierFlags] & kGlideRelevantModifiers) != 0;
              }];

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value StopModifierGlideMonitor(napi_env env, napi_callback_info /*info*/) {
  stopModifierGlideMonitorInternal();
  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static napi_value IsPrimaryMouseButtonPressed(napi_env env, napi_callback_info /*info*/) {
  bool pressed = ([NSEvent pressedMouseButtons] & 1) != 0;
  napi_value ret;
  napi_get_boolean(env, pressed, &ret);
  return ret;
}

static napi_value IsShiftKeyPressed(napi_env env, napi_callback_info /*info*/) {
  bool pressed = (([NSEvent modifierFlags] & NSEventModifierFlagShift) != 0);
  napi_value ret;
  napi_get_boolean(env, pressed, &ret);
  return ret;
}

static napi_value EnableWindowDragMonitor(napi_env env, napi_callback_info /*info*/) {
  ensureLeftMouseDownMonitor();
  napi_value ret;
  napi_get_boolean(env, gLeftMouseDownMonitor != nil, &ret);
  return ret;
}

static napi_value PerformWindowDrag(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value retFalse;
  napi_get_boolean(env, false, &retFalse);
  if (argc < 1 || ![NSThread isMainThread]) return retFalse;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win || ![win isVisible] || [win isMiniaturized] || ![win isMovable]) {
    return retFalse;
  }
  if (([win styleMask] & NSWindowStyleMaskFullScreen) != 0) {
    return retFalse;
  }
  if (([NSEvent pressedMouseButtons] & 1) == 0) {
    return retFalse;
  }

  NSEvent* dragEvent = nil;
  if (gLastLeftMouseDownEvent && [gLastLeftMouseDownEvent type] == NSEventTypeLeftMouseDown) {
    dragEvent = gLastLeftMouseDownEvent;
  } else {
    NSEvent* current = NSApp ? [NSApp currentEvent] : nil;
    if (current && [current type] == NSEventTypeLeftMouseDown) {
      dragEvent = current;
    }
  }
  if (!dragEvent) {
    return retFalse;
  }

  double age = [[NSProcessInfo processInfo] systemUptime] - [dragEvent timestamp];
  if (age < -0.5 || age > 30.0) {
    gLastLeftMouseDownEvent = nil;
    return retFalse;
  }

  NSWindow* evWin = [dragEvent window];
  if (!evWin || (evWin != win && [evWin parentWindow] != win)) {
    return retFalse;
  }

  gLastLeftMouseDownEvent = nil;
  @try {
    [win performWindowDragWithEvent:dragEvent];
  } @catch (NSException* ex) {
    (void)ex;
    return retFalse;
  }

  napi_value retTrue;
  napi_get_boolean(env, true, &retTrue);
  return retTrue;
}

static inline napi_value makeBool(napi_env env, bool value) {
  napi_value ret;
  napi_get_boolean(env, value, &ret);
  return ret;
}

static napi_value MoveWindowByDelta(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 3 || ![NSThread isMainThread]) return makeBool(env, false);

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win || [win isMiniaturized] || ([win styleMask] & NSWindowStyleMaskFullScreen) != 0) {
    return makeBool(env, false);
  }

  double dx = 0.0;
  double dy = 0.0;
  if (napi_get_value_double(env, args[1], &dx) != 0 ||
      napi_get_value_double(env, args[2], &dy) != 0 ||
      !std::isfinite(dx) || !std::isfinite(dy) ||
      dx < -1000000.0 || dx > 1000000.0 || dy < -1000000.0 || dy > 1000000.0) {
    return makeBool(env, false);
  }

  const double roundedDx = std::round(dx);
  const double roundedDy = std::round(dy);
  if (roundedDx == 0.0 && roundedDy == 0.0) {
    return makeBool(env, true);
  }

  NSRect frame = [win frame];
  // AppKit screen coordinates have +Y upward, while Electron DIP bounds have +Y downward.
  NSPoint nextOrigin = NSMakePoint(frame.origin.x + roundedDx, frame.origin.y - roundedDy);
  [win setFrameOrigin:nextOrigin];
  return makeBool(env, true);
}

static NSMapTable<NSWindow*, NSWindow*>* gAttachedDockChildToParent = nil;
static NSMapTable<NSWindow*, NSWindow*>* gPreDetachedDockChildToParent = nil;
static NSMapTable<NSWindow*, NSWindow*>* gPendingDockChildToParent = nil;
static id gDockChildPreDetachMonitor = nil;
static id gDockAppActiveObserver = nil;
static bool gPendingDockFlushScheduled = false;

static bool isWindowDockAttachEligible(NSWindow* win) {
  return win && [win isVisible] && ![win isMiniaturized] &&
         ([win styleMask] & NSWindowStyleMaskFullScreen) == 0;
}

static void ensureDockTables() {
  if (!gAttachedDockChildToParent) {
    gAttachedDockChildToParent = [NSMapTable weakToWeakObjectsMapTable];
  }
  if (!gPreDetachedDockChildToParent) {
    gPreDetachedDockChildToParent = [NSMapTable weakToWeakObjectsMapTable];
  }
  if (!gPendingDockChildToParent) {
    gPendingDockChildToParent = [NSMapTable weakToWeakObjectsMapTable];
  }
}

static bool hasPendingDockChildren() {
  if (!gPendingDockChildToParent) return false;
  for (NSWindow* w in gPendingDockChildToParent) {
    if (w) return true;
  }
  return false;
}

static bool hasAnyDockTrackedChild() {
  if (gAttachedDockChildToParent) {
    for (NSWindow* w in gAttachedDockChildToParent) {
      if (w) return true;
    }
  }
  if (gPreDetachedDockChildToParent) {
    for (NSWindow* w in gPreDetachedDockChildToParent) {
      if (w) return true;
    }
  }
  if (hasPendingDockChildren()) {
    return true;
  }
  return false;
}

static void cleanupDockMonitorsIfIdle() {
  if (hasAnyDockTrackedChild()) return;
  if (gDockChildPreDetachMonitor) {
    [NSEvent removeMonitor:gDockChildPreDetachMonitor];
    gDockChildPreDetachMonitor = nil;
  }
  if (gDockAppActiveObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:gDockAppActiveObserver];
    gDockAppActiveObserver = nil;
  }
}

static bool applyNativeChildAttachNow(NSWindow* parentWin, NSWindow* childWin) {
  if (!isWindowDockAttachEligible(parentWin) || !isWindowDockAttachEligible(childWin)) {
    return false;
  }
  if (![NSApp isActive] || ![parentWin isKeyWindow]) {
    return false;
  }
  if ([childWin level] != [parentWin level]) {
    return false;
  }
  NSWindow* currentParent = [childWin parentWindow];
  if (currentParent && currentParent != parentWin) {
    [currentParent removeChildWindow:childWin];
  }
  if ([childWin parentWindow] != parentWin) {
    // Raise the child to the anchor's z-slot right before binding so WindowServer does not
    // pull the anchor down toward a stale background child window.
    [childWin orderWindow:NSWindowAbove relativeTo:[parentWin windowNumber]];
    [parentWin addChildWindow:childWin ordered:NSWindowAbove];
  }
  [gAttachedDockChildToParent setObject:parentWin forKey:childWin];
  return true;
}

static void flushPendingDockChildren() {
  gPendingDockFlushScheduled = false;
  if (!gPendingDockChildToParent) {
    cleanupDockMonitorsIfIdle();
    return;
  }
  NSMutableArray<NSWindow*>* pendingChildren = nil;
  for (NSWindow* childWin in gPendingDockChildToParent) {
    if (childWin) {
      if (!pendingChildren) pendingChildren = [NSMutableArray array];
      [pendingChildren addObject:childWin];
    }
  }
  if (!pendingChildren) {
    cleanupDockMonitorsIfIdle();
    return;
  }
  const bool mouseDown = ([NSEvent pressedMouseButtons] & 1) != 0;
  const bool appActive = [NSApp isActive];
  for (NSWindow* childWin in pendingChildren) {
    NSWindow* parentWin = [gPendingDockChildToParent objectForKey:childWin];
    if (!parentWin || !isWindowDockAttachEligible(parentWin) || !isWindowDockAttachEligible(childWin)) {
      [gPendingDockChildToParent removeObjectForKey:childWin];
      continue;
    }
    if (!appActive || ![parentWin isKeyWindow] || mouseDown) {
      continue;
    }
    [gPendingDockChildToParent removeObjectForKey:childWin];
    applyNativeChildAttachNow(parentWin, childWin);
  }
  cleanupDockMonitorsIfIdle();
}

static void schedulePendingDockAttachFlush() {
  if (gPendingDockFlushScheduled || !hasPendingDockChildren()) return;
  gPendingDockFlushScheduled = true;
  dispatch_async(dispatch_get_main_queue(), ^{
    flushPendingDockChildren();
  });
}

static void ensureDockAppActiveObserver() {
  if (gDockAppActiveObserver) return;
  gDockAppActiveObserver = [[NSNotificationCenter defaultCenter]
      addObserverForName:NSApplicationDidBecomeActiveNotification
                  object:NSApp
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(__unused NSNotification* note) {
                if (hasPendingDockChildren()) {
                  schedulePendingDockAttachFlush();
                }
              }];
}

static void preDetachTrackedDockChild(NSWindow* childWin, NSWindow* parentWin) {
  if (!childWin || !parentWin) return;
  [gAttachedDockChildToParent removeObjectForKey:childWin];
  [gPendingDockChildToParent removeObjectForKey:childWin];
  if ([childWin parentWindow] == parentWin) {
    [parentWin removeChildWindow:childWin];
  }
  [gPreDetachedDockChildToParent setObject:parentWin forKey:childWin];
}

static void reattachPreDetachedChildrenForParent(NSWindow* parentWin, bool allowImmediate) {
  if (!parentWin || !gPreDetachedDockChildToParent || !isWindowDockAttachEligible(parentWin)) return;
  NSMutableArray<NSWindow*>* toReattach = nil;
  for (NSWindow* childWin in gPreDetachedDockChildToParent) {
    if (!childWin) continue;
    NSWindow* pWin = [gPreDetachedDockChildToParent objectForKey:childWin];
    if (pWin == parentWin) {
      if (!toReattach) toReattach = [NSMutableArray array];
      [toReattach addObject:childWin];
    }
  }
  if (!toReattach) return;
  const bool canAttachNow =
      allowImmediate && [NSApp isActive] && [parentWin isKeyWindow] && ([NSEvent pressedMouseButtons] & 1) == 0;
  for (NSWindow* childWin in toReattach) {
    [gPreDetachedDockChildToParent removeObjectForKey:childWin];
    if (!isWindowDockAttachEligible(childWin)) continue;
    if (canAttachNow) {
      applyNativeChildAttachNow(parentWin, childWin);
    } else {
      [gPendingDockChildToParent setObject:parentWin forKey:childWin];
    }
  }
  if (!canAttachNow && hasPendingDockChildren()) {
    ensureDockAppActiveObserver();
    schedulePendingDockAttachFlush();
  }
}

static void stopDockChildPreDetachMonitorInternal() {
  if (gDockChildPreDetachMonitor) {
    [NSEvent removeMonitor:gDockChildPreDetachMonitor];
    gDockChildPreDetachMonitor = nil;
  }
  if (gDockAppActiveObserver) {
    [[NSNotificationCenter defaultCenter] removeObserver:gDockAppActiveObserver];
    gDockAppActiveObserver = nil;
  }
  gPendingDockFlushScheduled = false;
  [gAttachedDockChildToParent removeAllObjects];
  [gPreDetachedDockChildToParent removeAllObjects];
  [gPendingDockChildToParent removeAllObjects];
}

static void ensureDockChildPreDetachMonitor() {
  if (gDockChildPreDetachMonitor) return;
  NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskMouseMoved;
  gDockChildPreDetachMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                                      handler:^NSEvent*(NSEvent* event) {
    NSEventType type = [event type];
    if (type == NSEventTypeLeftMouseUp) {
      if (hasPendingDockChildren()) {
        schedulePendingDockAttachFlush();
      }
      return event;
    }
    NSWindow* evWin = [event window];
    if (!evWin) return event;
    if (type == NSEventTypeLeftMouseDown) {
      NSWindow* attachedParent =
          gAttachedDockChildToParent ? [gAttachedDockChildToParent objectForKey:evWin] : nil;
      if (attachedParent) {
        preDetachTrackedDockChild(evWin, attachedParent);
        return event;
      }
      NSWindow* pendingParent =
          gPendingDockChildToParent ? [gPendingDockChildToParent objectForKey:evWin] : nil;
      if (pendingParent) {
        [gPendingDockChildToParent removeObjectForKey:evWin];
        [gPreDetachedDockChildToParent setObject:pendingParent forKey:evWin];
        return event;
      }
      // LeftMouseDown always defers addChildWindow until AppKit finishes ordering and mouse-up.
      reattachPreDetachedChildrenForParent(evWin, false);
      return event;
    }
    // Chromium `-webkit-app-region: drag` / WindowServer drag regions can start moving a window
    // before NSEventTypeLeftMouseDown reaches this local monitor, so pre-detach on titlebar hover
    // while the primary button is released (and re-attach on anchor titlebar hover).
    if (type == NSEventTypeMouseMoved && ([NSEvent pressedMouseButtons] & 1) == 0) {
      NSRect frame = [evWin frame];
      NSPoint loc = [event locationInWindow];
      if (loc.x >= 0.0 && loc.x <= frame.size.width && loc.y >= frame.size.height - 48.0 &&
          loc.y <= frame.size.height) {
        NSWindow* attachedParent =
            gAttachedDockChildToParent ? [gAttachedDockChildToParent objectForKey:evWin] : nil;
        if (attachedParent) {
          preDetachTrackedDockChild(evWin, attachedParent);
          return event;
        }
        NSWindow* pendingParent =
            gPendingDockChildToParent ? [gPendingDockChildToParent objectForKey:evWin] : nil;
        if (pendingParent) {
          [gPendingDockChildToParent removeObjectForKey:evWin];
          [gPreDetachedDockChildToParent setObject:pendingParent forKey:evWin];
          return event;
        }
        if ([NSApp isActive] && [evWin isKeyWindow]) {
          reattachPreDetachedChildrenForParent(evWin, true);
          if (hasPendingDockChildren()) {
            flushPendingDockChildren();
          }
        }
      } else if ([NSApp isActive] && [evWin isKeyWindow] && hasPendingDockChildren()) {
        // Fallback if WindowServer swallowed LeftMouseUp during a native titlebar drag.
        schedulePendingDockAttachFlush();
      }
    }
    return event;
  }];
}

static napi_value AttachChildWindow(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 2 || ![NSThread isMainThread]) return makeBool(env, false);

  NSWindow* parentWin = resolveWindowFromBufferArg(env, args[0]);
  NSWindow* childWin = resolveWindowFromBufferArg(env, args[1]);
  if (!parentWin || !childWin || parentWin == childWin) {
    return makeBool(env, false);
  }
  if (!isWindowDockAttachEligible(parentWin) || !isWindowDockAttachEligible(childWin)) {
    return makeBool(env, false);
  }

  ensureDockTables();
  ensureDockChildPreDetachMonitor();
  ensureDockAppActiveObserver();

  NSWindow* currentParent = [childWin parentWindow];
  if (currentParent == parentWin) {
    [gPreDetachedDockChildToParent removeObjectForKey:childWin];
    [gPendingDockChildToParent removeObjectForKey:childWin];
    [gAttachedDockChildToParent setObject:parentWin forKey:childWin];
    return makeBool(env, true);
  }

  [gPreDetachedDockChildToParent removeObjectForKey:childWin];
  [gAttachedDockChildToParent removeObjectForKey:childWin];
  [gPendingDockChildToParent setObject:parentWin forKey:childWin];
  schedulePendingDockAttachFlush();
  return makeBool(env, true);
}

static napi_value DetachChildWindow(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 2 || ![NSThread isMainThread]) return makeBool(env, false);

  NSWindow* parentWin = resolveWindowFromBufferArg(env, args[0]);
  NSWindow* childWin = resolveWindowFromBufferArg(env, args[1]);
  if (!childWin) return makeBool(env, false);

  if (gAttachedDockChildToParent) {
    [gAttachedDockChildToParent removeObjectForKey:childWin];
  }
  if (gPreDetachedDockChildToParent) {
    [gPreDetachedDockChildToParent removeObjectForKey:childWin];
  }
  if (gPendingDockChildToParent) {
    [gPendingDockChildToParent removeObjectForKey:childWin];
  }
  cleanupDockMonitorsIfIdle();

  NSWindow* currentParent = [childWin parentWindow];
  if (!currentParent) {
    return makeBool(env, true);
  }
  if (parentWin && currentParent != parentWin) {
    return makeBool(env, false);
  }
  [currentParent removeChildWindow:childWin];
  return makeBool(env, true);
}

static napi_value IsChildWindowAttached(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 2 || ![NSThread isMainThread]) return makeBool(env, false);

  NSWindow* parentWin = resolveWindowFromBufferArg(env, args[0]);
  NSWindow* childWin = resolveWindowFromBufferArg(env, args[1]);
  if (!parentWin || !childWin) return makeBool(env, false);
  return makeBool(env, [childWin parentWindow] == parentWin);
}

static napi_value IsWindowInLiveResize(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value undef = nullptr;
  napi_get_undefined(env, &undef);
  if (argc < 1 || ![NSThread isMainThread]) return undef;

  NSWindow* win = resolveWindowFromBufferArg(env, args[0]);
  if (!win) return undef;
  return makeBool(env, [win inLiveResize]);
}

extern "C" __attribute__((visibility("default"))) int32_t node_api_module_get_api_version_v1(void) {
  return 8;
}

extern "C" __attribute__((visibility("default"))) napi_value napi_register_module_v1(
    napi_env env, napi_value exports) {
  napi_value fnList, fnWrap, fnUpdate, fnRemove, fnAccMove, fnExclWinMenu, fnStartMon, fnStopMon,
      fnStartDrag, fnStopDrag, fnIsPrimaryPressed, fnIsShiftPressed, fnEnableWinDragMon, fnPerformWinDrag,
      fnMoveWinDelta, fnAttachChild, fnDetachChild, fnIsChildAttached, fnIsInLiveResize,
      fnStartSwipe, fnStopSwipe, fnGetWinNum, fnSyncSwipeOverlay, fnRemoveSwipeOverlay,
      fnStartGlide, fnStopGlide;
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
  napi_create_function(env, "isShiftKeyPressed", NAPI_AUTO_LENGTH, IsShiftKeyPressed, nullptr, &fnIsShiftPressed);
  napi_create_function(env, "enableWindowDragMonitor", NAPI_AUTO_LENGTH, EnableWindowDragMonitor, nullptr, &fnEnableWinDragMon);
  napi_create_function(env, "performWindowDrag", NAPI_AUTO_LENGTH, PerformWindowDrag, nullptr, &fnPerformWinDrag);
  napi_create_function(env, "moveWindowByDelta", NAPI_AUTO_LENGTH, MoveWindowByDelta, nullptr, &fnMoveWinDelta);
  napi_create_function(env, "attachChildWindow", NAPI_AUTO_LENGTH, AttachChildWindow, nullptr, &fnAttachChild);
  napi_create_function(env, "detachChildWindow", NAPI_AUTO_LENGTH, DetachChildWindow, nullptr, &fnDetachChild);
  napi_create_function(env, "isChildWindowAttached", NAPI_AUTO_LENGTH, IsChildWindowAttached, nullptr, &fnIsChildAttached);
  napi_create_function(env, "isWindowInLiveResize", NAPI_AUTO_LENGTH, IsWindowInLiveResize, nullptr, &fnIsInLiveResize);
  napi_create_function(env, "startScrollSwipeMonitor", NAPI_AUTO_LENGTH, StartScrollSwipeMonitor, nullptr, &fnStartSwipe);
  napi_create_function(env, "stopScrollSwipeMonitor", NAPI_AUTO_LENGTH, StopScrollSwipeMonitor, nullptr, &fnStopSwipe);
  napi_create_function(env, "getWindowNumber", NAPI_AUTO_LENGTH, GetWindowNumber, nullptr, &fnGetWinNum);
  napi_create_function(env, "syncSwipeOverlayState", NAPI_AUTO_LENGTH, SyncSwipeOverlayState, nullptr, &fnSyncSwipeOverlay);
  napi_create_function(env, "removeSwipeOverlay", NAPI_AUTO_LENGTH, RemoveSwipeOverlay, nullptr, &fnRemoveSwipeOverlay);
  napi_create_function(env, "startModifierGlideMonitor", NAPI_AUTO_LENGTH, StartModifierGlideMonitor, nullptr, &fnStartGlide);
  napi_create_function(env, "stopModifierGlideMonitor", NAPI_AUTO_LENGTH, StopModifierGlideMonitor, nullptr, &fnStopGlide);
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
  napi_set_named_property(env, exports, "isShiftKeyPressed", fnIsShiftPressed);
  napi_set_named_property(env, exports, "enableWindowDragMonitor", fnEnableWinDragMon);
  napi_set_named_property(env, exports, "performWindowDrag", fnPerformWinDrag);
  napi_set_named_property(env, exports, "moveWindowByDelta", fnMoveWinDelta);
  napi_set_named_property(env, exports, "attachChildWindow", fnAttachChild);
  napi_set_named_property(env, exports, "detachChildWindow", fnDetachChild);
  napi_set_named_property(env, exports, "isChildWindowAttached", fnIsChildAttached);
  napi_set_named_property(env, exports, "isWindowInLiveResize", fnIsInLiveResize);
  napi_set_named_property(env, exports, "startScrollSwipeMonitor", fnStartSwipe);
  napi_set_named_property(env, exports, "stopScrollSwipeMonitor", fnStopSwipe);
  napi_set_named_property(env, exports, "getWindowNumber", fnGetWinNum);
  napi_set_named_property(env, exports, "syncSwipeOverlayState", fnSyncSwipeOverlay);
  napi_set_named_property(env, exports, "removeSwipeOverlay", fnRemoveSwipeOverlay);
  napi_set_named_property(env, exports, "startModifierGlideMonitor", fnStartGlide);
  napi_set_named_property(env, exports, "stopModifierGlideMonitor", fnStopGlide);
  napi_add_env_cleanup_hook(env, onEnvCleanup, nullptr);
  return exports;
}
