// Windows 11 Snap Layouts native WM_NCHITTEST helper for custom titlebar Maximize button.
// Built as a pure Node-API C ABI addon with zero external Node headers or .lib dependencies.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

extern "C" {
typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;
typedef struct napi_threadsafe_function__* napi_threadsafe_function;
typedef int32_t napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);
typedef void (*napi_finalize)(napi_env env, void* finalize_data, void* finalize_hint);
typedef void (*napi_threadsafe_function_call_js)(napi_env env,
                                                 napi_value js_callback,
                                                 void* context,
                                                 void* data);

typedef enum { napi_ok = 0 } napi_status_enum;
typedef enum { napi_tsfn_nonblocking = 0, napi_tsfn_blocking = 1 } napi_threadsafe_function_call_mode;
typedef enum { napi_tsfn_release = 0, napi_tsfn_abort = 1 } napi_threadsafe_function_release_mode;

#define NAPI_AUTO_LENGTH ((size_t)-1)

using fn_napi_get_cb_info = napi_status (*)(napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**);
using fn_napi_get_buffer_info = napi_status (*)(napi_env, napi_value, void**, size_t*);
using fn_napi_get_value_double = napi_status (*)(napi_env, napi_value, double*);
using fn_napi_get_value_bool = napi_status (*)(napi_env, napi_value, bool*);
using fn_napi_create_object = napi_status (*)(napi_env, napi_value*);
using fn_napi_create_double = napi_status (*)(napi_env, double, napi_value*);
using fn_napi_create_string_utf8 = napi_status (*)(napi_env, const char*, size_t, napi_value*);
using fn_napi_get_boolean = napi_status (*)(napi_env, bool, napi_value*);
using fn_napi_get_undefined = napi_status (*)(napi_env, napi_value*);
using fn_napi_create_function = napi_status (*)(napi_env, const char*, size_t, napi_callback, void*, napi_value*);
using fn_napi_set_named_property = napi_status (*)(napi_env, napi_value, const char*, napi_value);
using fn_napi_call_function = napi_status (*)(napi_env, napi_value, napi_value, size_t, const napi_value*, napi_value*);
using fn_napi_create_threadsafe_function = napi_status (*)(napi_env,
                                                           napi_value,
                                                           napi_value,
                                                           napi_value,
                                                           size_t,
                                                           size_t,
                                                           void*,
                                                           napi_finalize,
                                                           void*,
                                                           napi_threadsafe_function_call_js,
                                                           napi_threadsafe_function*);
using fn_napi_call_threadsafe_function = napi_status (*)(napi_threadsafe_function,
                                                         void*,
                                                         napi_threadsafe_function_call_mode);
using fn_napi_release_threadsafe_function = napi_status (*)(napi_threadsafe_function,
                                                            napi_threadsafe_function_release_mode);
using fn_napi_unref_threadsafe_function = napi_status (*)(napi_env, napi_threadsafe_function);
using fn_napi_add_env_cleanup_hook = napi_status (*)(napi_env, void (*)(void*), void*);
}

struct NapiApi {
  fn_napi_get_cb_info get_cb_info = nullptr;
  fn_napi_get_buffer_info get_buffer_info = nullptr;
  fn_napi_get_value_double get_value_double = nullptr;
  fn_napi_get_value_bool get_value_bool = nullptr;
  fn_napi_create_object create_object = nullptr;
  fn_napi_create_double create_double = nullptr;
  fn_napi_create_string_utf8 create_string_utf8 = nullptr;
  fn_napi_get_boolean get_boolean = nullptr;
  fn_napi_get_undefined get_undefined = nullptr;
  fn_napi_create_function create_function = nullptr;
  fn_napi_set_named_property set_named_property = nullptr;
  fn_napi_call_function call_function = nullptr;
  fn_napi_create_threadsafe_function create_threadsafe_function = nullptr;
  fn_napi_call_threadsafe_function call_threadsafe_function = nullptr;
  fn_napi_release_threadsafe_function release_threadsafe_function = nullptr;
  fn_napi_unref_threadsafe_function unref_threadsafe_function = nullptr;
  fn_napi_add_env_cleanup_hook add_env_cleanup_hook = nullptr;
  bool resolved = false;
};

static NapiApi g_napi;

static FARPROC resolveNapiProc(HMODULE primary, HMODULE fallback, const char* name) {
  FARPROC proc = primary ? GetProcAddress(primary, name) : nullptr;
  if (!proc && fallback) {
    proc = GetProcAddress(fallback, name);
  }
  return proc;
}

static bool initNapiApi() {
  if (g_napi.resolved) return true;
  HMODULE primary = GetModuleHandleW(nullptr);
  HMODULE fallback = GetModuleHandleW(L"node.dll");

#define LOAD_NAPI(field, sym)                                                     \
  do {                                                                            \
    g_napi.field = reinterpret_cast<decltype(g_napi.field)>(                      \
        resolveNapiProc(primary, fallback, sym));                                 \
    if (!g_napi.field) return false;                                              \
  } while (0)

  LOAD_NAPI(get_cb_info, "napi_get_cb_info");
  LOAD_NAPI(get_buffer_info, "napi_get_buffer_info");
  LOAD_NAPI(get_value_double, "napi_get_value_double");
  LOAD_NAPI(get_value_bool, "napi_get_value_bool");
  LOAD_NAPI(create_object, "napi_create_object");
  LOAD_NAPI(create_double, "napi_create_double");
  LOAD_NAPI(create_string_utf8, "napi_create_string_utf8");
  LOAD_NAPI(get_boolean, "napi_get_boolean");
  LOAD_NAPI(get_undefined, "napi_get_undefined");
  LOAD_NAPI(create_function, "napi_create_function");
  LOAD_NAPI(set_named_property, "napi_set_named_property");
  LOAD_NAPI(call_function, "napi_call_function");
  LOAD_NAPI(create_threadsafe_function, "napi_create_threadsafe_function");
  LOAD_NAPI(call_threadsafe_function, "napi_call_threadsafe_function");
  LOAD_NAPI(release_threadsafe_function, "napi_release_threadsafe_function");
  LOAD_NAPI(unref_threadsafe_function, "napi_unref_threadsafe_function");
  LOAD_NAPI(add_env_cleanup_hook, "napi_add_env_cleanup_hook");

#undef LOAD_NAPI
  g_napi.resolved = true;
  return true;
}

constexpr UINT_PTR kSnapSubclassId = 0x47424653;            // 'GBFS'
constexpr UINT_PTR kChildSnapSubclassId = 0x47424643;       // 'GBFC'
constexpr UINT_PTR kCursorWatchSubclassId = 0x47424357;     // 'GBCW'
constexpr UINT_PTR kChildCursorWatchSubclassId = 0x47424343;// 'GBCC'
constexpr UINT_PTR kCursorThrottleTimerId = 0x47424354;     // 'GBCT'
constexpr UINT_PTR kCursorChildRescanTimerId = 0x47424352;  // 'GBCR'
constexpr UINT kWmStartNativeDrag = WM_APP + 0x5A3;
constexpr ULONGLONG kCursorNotifyMinIntervalMs = 16;
constexpr UINT kCursorChildRescanDelaysMs[] = {32u, 120u, 400u};

struct SubclassState {
  HWND hwnd = nullptr;
  bool enabled = false;
  double rightOffsetDip = 0.0;
  double topDip = 0.0;
  double widthDip = 0.0;
  double heightDip = 0.0;
  bool topDragEnabled = false;
  double topDragHeightDip = 0.0;
  double topDragLeftMarginDip = 0.0;
  double topDragRightMarginDip = 0.0;
  double directResizeMinContentWidthDip = 0.0;
  bool hovered = false;
  bool pressed = false;
  bool nativeDragPending = false;
  napi_threadsafe_function tsfn = nullptr;
  std::vector<HWND> childHwnds;
};

struct CursorWatchState {
  HWND hwnd = nullptr;
  uint64_t generation = 0;
  napi_threadsafe_function tsfn = nullptr;
  bool notifyPending = false;
  bool trailingTimerArmed = false;
  bool childRescanTimerArmed = false;
  size_t childRescanStage = 0;
  bool wasIconic = false;
  bool clientLeaveArmed = false;
  bool ncLeaveArmed = false;
  ULONGLONG lastNotifyTick = 0;
  std::unordered_set<HWND> childHwnds;
  std::unordered_set<HWND> armedLeaveChildren;
};

struct CursorWatchCallbackCtx {
  HWND hwnd = nullptr;
  uint64_t generation = 0;
};

static std::unordered_map<HWND, SubclassState*> g_states;
static std::unordered_map<HWND, CursorWatchState*> g_cursorStates;
static std::atomic<uint64_t> g_cursorWatchGen{0};

static bool isPrimaryMouseButtonDown() {
  const int primaryVk = GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON;
  return (GetAsyncKeyState(primaryVk) & 0x8000) != 0;
}

static bool isSecondaryMouseButtonDown() {
  const int secondaryVk = GetSystemMetrics(SM_SWAPBUTTON) ? VK_LBUTTON : VK_RBUTTON;
  return (GetAsyncKeyState(secondaryVk) & 0x8000) != 0;
}

static bool isShiftKeyDown() {
  return (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0;
}

using fn_GetDpiForWindow = UINT(WINAPI*)(HWND);
using fn_IsWindowArranged = BOOL(WINAPI*)(HWND);
using fn_DwmGetWindowAttribute = HRESULT(WINAPI*)(HWND, DWORD, PVOID, DWORD);

constexpr DWORD kDwmwaExtendedFrameBounds = 9;

static UINT getWindowDpi(HWND hwnd) {
  static fn_GetDpiForWindow pGetDpiForWindow = []() -> fn_GetDpiForWindow {
    HMODULE user32 = GetModuleHandleW(L"user32.dll");
    return user32 ? reinterpret_cast<fn_GetDpiForWindow>(GetProcAddress(user32, "GetDpiForWindow"))
                  : nullptr;
  }();
  if (pGetDpiForWindow && hwnd) {
    UINT dpi = pGetDpiForWindow(hwnd);
    if (dpi > 0) return dpi;
  }
  return 96;
}

static fn_IsWindowArranged getIsWindowArrangedProc() {
  static fn_IsWindowArranged pIsWindowArranged = []() -> fn_IsWindowArranged {
    HMODULE user32 = GetModuleHandleW(L"user32.dll");
    return user32
               ? reinterpret_cast<fn_IsWindowArranged>(GetProcAddress(user32, "IsWindowArranged"))
               : nullptr;
  }();
  return pIsWindowArranged;
}

static fn_DwmGetWindowAttribute getDwmGetWindowAttributeProc() {
  static fn_DwmGetWindowAttribute pDwmGetWindowAttribute = []() -> fn_DwmGetWindowAttribute {
    HMODULE dwmapi = GetModuleHandleW(L"dwmapi.dll");
    if (!dwmapi) {
      dwmapi = LoadLibraryW(L"dwmapi.dll");
    }
    return dwmapi ? reinterpret_cast<fn_DwmGetWindowAttribute>(
                        GetProcAddress(dwmapi, "DwmGetWindowAttribute"))
                  : nullptr;
  }();
  return pDwmGetWindowAttribute;
}

static LONG absDiffLong(LONG a, LONG b) {
  return a >= b ? (a - b) : (b - a);
}

static LONG maxLong(LONG a, LONG b) {
  return a >= b ? a : b;
}

static void callJsEvent(napi_env env, napi_value js_callback, void* /*context*/, void* data) {
  const char* eventName = static_cast<const char*>(data);
  if (!env || !js_callback || !eventName) return;
  napi_value undefined = nullptr;
  napi_value arg = nullptr;
  if (g_napi.get_undefined(env, &undefined) != napi_ok) return;
  if (g_napi.create_string_utf8(env, eventName, NAPI_AUTO_LENGTH, &arg) != napi_ok) return;
  g_napi.call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

static void emitEvent(SubclassState* state, const char* eventName) {
  if (!state || !state->tsfn || !eventName) return;
  g_napi.call_threadsafe_function(
      state->tsfn, const_cast<char*>(eventName), napi_tsfn_nonblocking);
}

static void clearInteractionState(SubclassState* state) {
  if (!state) return;
  if (state->pressed) {
    state->pressed = false;
    emitEvent(state, "press-up");
  }
  if (state->hovered) {
    state->hovered = false;
    emitEvent(state, "hover-leave");
  }
}

static bool isPointInMaxButton(HWND hwnd, const SubclassState* state, LPARAM lParam) {
  if (!state || !state->enabled || state->widthDip <= 0.0 || state->heightDip <= 0.0) {
    return false;
  }
  POINT pt{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
  if (!ScreenToClient(hwnd, &pt)) return false;

  RECT clientRect{};
  if (!GetClientRect(hwnd, &clientRect)) return false;

  const UINT dpi = getWindowDpi(hwnd);
  const double scale = 96.0 / static_cast<double>(dpi);
  const double clientWidthDip = static_cast<double>(clientRect.right - clientRect.left) * scale;
  const double dipX = static_cast<double>(pt.x) * scale;
  const double dipY = static_cast<double>(pt.y) * scale;

  const double rightDip = clientWidthDip - state->rightOffsetDip;
  const double leftDip = rightDip - state->widthDip;
  const double topDip = state->topDip;
  const double bottomDip = topDip + state->heightDip;

  return dipX >= leftDip && dipX < rightDip && dipY >= topDip && dipY < bottomDip;
}

static bool isPointInTopDragBand(HWND hwnd,
                                 const SubclassState* state,
                                 LPARAM lParam,
                                 double* outDipY = nullptr) {
  if (!state || !state->topDragEnabled || state->topDragHeightDip <= 0.0) {
    return false;
  }
  POINT pt{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
  if (!ScreenToClient(hwnd, &pt)) return false;

  RECT clientRect{};
  if (!GetClientRect(hwnd, &clientRect)) return false;

  const UINT dpi = getWindowDpi(hwnd);
  const double scale = 96.0 / static_cast<double>(dpi);
  const double clientWidthDip = static_cast<double>(clientRect.right - clientRect.left) * scale;
  const double dipX = static_cast<double>(pt.x) * scale;
  const double dipY = static_cast<double>(pt.y) * scale;

  const double leftDip = state->topDragLeftMarginDip;
  const double rightDip = clientWidthDip - state->topDragRightMarginDip;
  if (rightDip <= leftDip) {
    return false;
  }

  if (dipX >= leftDip && dipX < rightDip && dipY >= 0.0 && dipY < state->topDragHeightDip) {
    if (outDipY) *outDipY = dipY;
    return true;
  }
  return false;
}

static LRESULT CALLBACK SnapSubclassProc(HWND hwnd,
                                         UINT msg,
                                         WPARAM wParam,
                                         LPARAM lParam,
                                         UINT_PTR uIdSubclass,
                                         DWORD_PTR dwRefData);

static LRESULT CALLBACK ChildSnapSubclassProc(HWND hwnd,
                                              UINT msg,
                                              WPARAM wParam,
                                              LPARAM lParam,
                                              UINT_PTR /*uIdSubclass*/,
                                              DWORD_PTR dwRefData) {
  auto* state = reinterpret_cast<SubclassState*>(dwRefData);
  if (!state) {
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  switch (msg) {
    case WM_NCHITTEST: {
      if ((state->enabled && state->widthDip > 0.0 && state->heightDip > 0.0 &&
           isPointInMaxButton(state->hwnd, state, lParam)) ||
          (state->topDragEnabled && state->topDragHeightDip > 0.0 &&
           isPointInTopDragBand(state->hwnd, state, lParam))) {
        return HTTRANSPARENT;
      }
      break;
    }

    case WM_NCDESTROY: {
      auto& children = state->childHwnds;
      children.erase(std::remove(children.begin(), children.end(), hwnd), children.end());
      RemoveWindowSubclass(hwnd, ChildSnapSubclassProc, kChildSnapSubclassId);
      return DefSubclassProc(hwnd, msg, wParam, lParam);
    }

    default:
      break;
  }

  return DefSubclassProc(hwnd, msg, wParam, lParam);
}

static void armNcMouseLeave(HWND hwnd) {
  if (!hwnd) return;
  TRACKMOUSEEVENT tme{};
  tme.cbSize = sizeof(TRACKMOUSEEVENT);
  tme.dwFlags = TME_LEAVE | TME_NONCLIENT;
  tme.hwndTrack = hwnd;
  TrackMouseEvent(&tme);
}

static void attachChildSubclass(SubclassState* state, HWND child) {
  if (!state || !child || child == state->hwnd || !IsWindow(child)) return;
  if (GetWindowThreadProcessId(child, nullptr) != GetCurrentThreadId()) return;
  auto& children = state->childHwnds;
  if (std::find(children.begin(), children.end(), child) != children.end()) {
    return;
  }
  if (SetWindowSubclass(child, ChildSnapSubclassProc, kChildSnapSubclassId, reinterpret_cast<DWORD_PTR>(state))) {
    children.push_back(child);
  }
}

static BOOL CALLBACK enumChildAttachProc(HWND child, LPARAM lParam) {
  auto* state = reinterpret_cast<SubclassState*>(lParam);
  attachChildSubclass(state, child);
  return TRUE;
}

static void ensureChildSubclasses(SubclassState* state) {
  if (!state || !state->hwnd || !IsWindow(state->hwnd)) return;
  EnumChildWindows(state->hwnd, enumChildAttachProc, reinterpret_cast<LPARAM>(state));
}

static void cleanupSubclassState(HWND hwnd, SubclassState* state, bool removeSubclass) {
  if (!state) return;
  for (HWND child : state->childHwnds) {
    if (IsWindow(child)) {
      RemoveWindowSubclass(child, ChildSnapSubclassProc, kChildSnapSubclassId);
    }
  }
  state->childHwnds.clear();
  if (removeSubclass && IsWindow(hwnd)) {
    RemoveWindowSubclass(hwnd, SnapSubclassProc, kSnapSubclassId);
  }
  if (state->tsfn) {
    g_napi.release_threadsafe_function(state->tsfn, napi_tsfn_abort);
    state->tsfn = nullptr;
  }
  delete state;
}

static LONG computeDirectResizeMinWinWidthPx(HWND hwnd, double minContentWidthDip) {
  if (!hwnd || !std::isfinite(minContentWidthDip) || minContentWidthDip <= 0.0 ||
      minContentWidthDip > 10000.0) {
    return 0;
  }
  RECT winRect{};
  RECT clientRect{};
  if (!GetWindowRect(hwnd, &winRect) || !GetClientRect(hwnd, &clientRect)) {
    return 0;
  }
  const UINT dpi = getWindowDpi(hwnd);
  const LONG minClientPx = static_cast<LONG>(
      std::ceil((minContentWidthDip * static_cast<double>(dpi) / 96.0) - 1e-6));
  if (minClientPx <= 0) {
    return 0;
  }
  const LONG ncExtraW = (winRect.right - winRect.left) - (clientRect.right - clientRect.left);
  const LONG maxReasonableNc =
      maxLong(64, static_cast<LONG>((static_cast<LONGLONG>(dpi) * 48 + 48) / 96));
  if (ncExtraW < 0 || ncExtraW > maxReasonableNc) {
    return 0;
  }
  return minClientPx + ncExtraW;
}

static LRESULT CALLBACK SnapSubclassProc(HWND hwnd,
                                         UINT msg,
                                         WPARAM wParam,
                                         LPARAM lParam,
                                         UINT_PTR /*uIdSubclass*/,
                                         DWORD_PTR dwRefData) {
  auto* state = reinterpret_cast<SubclassState*>(dwRefData);
  if (!state) {
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  switch (msg) {
    case WM_NCHITTEST: {
      LRESULT base = DefSubclassProc(hwnd, msg, wParam, lParam);
      if (state->enabled && state->widthDip > 0.0 && state->heightDip > 0.0 &&
          (base == HTCLIENT || base == HTCAPTION) && isPointInMaxButton(hwnd, state, lParam)) {
        return HTMAXBUTTON;
      }
      double dipY = 0.0;
      if (state->topDragEnabled && state->topDragHeightDip > 0.0 &&
          (base == HTCLIENT || base == HTTOP) &&
          isPointInTopDragBand(hwnd, state, lParam, &dipY)) {
        if (base == HTCLIENT || dipY >= 2.0) {
          return HTCAPTION;
        }
      }
      return base;
    }

    case WM_NCMOUSEMOVE: {
      if (state->enabled && wParam == HTMAXBUTTON) {
        if (!state->hovered) {
          state->hovered = true;
          armNcMouseLeave(hwnd);
          emitEvent(state, "hover-enter");
        }
        return DefSubclassProc(hwnd, msg, wParam, lParam);
      }
      clearInteractionState(state);
      break;
    }

    case WM_PARENTNOTIFY: {
      if (LOWORD(wParam) == WM_CREATE && lParam) {
        attachChildSubclass(state, reinterpret_cast<HWND>(lParam));
      }
      break;
    }

    case WM_MOUSEMOVE:
    case WM_NCMOUSELEAVE:
    case WM_MOUSELEAVE:
    case WM_CAPTURECHANGED: {
      clearInteractionState(state);
      break;
    }

    case WM_ACTIVATE: {
      if (LOWORD(wParam) == WA_INACTIVE) {
        clearInteractionState(state);
      }
      break;
    }

    case WM_NCLBUTTONDOWN: {
      if (state->enabled && wParam == HTMAXBUTTON) {
        if (!state->hovered) {
          state->hovered = true;
          armNcMouseLeave(hwnd);
          emitEvent(state, "hover-enter");
        }
        if (!state->pressed) {
          state->pressed = true;
          emitEvent(state, "press-down");
        }
        return 0;
      }
      if (state->topDragEnabled && state->topDragHeightDip > 0.0 && wParam == HTCAPTION &&
          isPointInTopDragBand(hwnd, state, lParam)) {
        return DefWindowProcW(hwnd, msg, wParam, lParam);
      }
      break;
    }

    case WM_NCLBUTTONUP: {
      if (state->enabled && wParam == HTMAXBUTTON) {
        const bool wasPressed = state->pressed;
        if (state->pressed) {
          state->pressed = false;
          emitEvent(state, "press-up");
        }
        if (wasPressed) {
          emitEvent(state, "click");
        }
        return 0;
      }
      if (state->pressed) {
        state->pressed = false;
        emitEvent(state, "press-up");
      }
      break;
    }

    case WM_NCLBUTTONDBLCLK: {
      if (state->enabled && wParam == HTMAXBUTTON) {
        return 0;
      }
      if (state->topDragEnabled && state->topDragHeightDip > 0.0 && wParam == HTCAPTION &&
          isPointInTopDragBand(hwnd, state, lParam)) {
        return DefWindowProcW(hwnd, msg, wParam, lParam);
      }
      break;
    }

    case WM_SIZING: {
      bool clamped = false;
      if (state->directResizeMinContentWidthDip > 0.0 && lParam != 0 &&
          !IsIconic(hwnd) && !IsZoomed(hwnd)) {
        const bool leftEdge =
            wParam == WMSZ_LEFT || wParam == WMSZ_TOPLEFT || wParam == WMSZ_BOTTOMLEFT;
        const bool rightEdge =
            wParam == WMSZ_RIGHT || wParam == WMSZ_TOPRIGHT || wParam == WMSZ_BOTTOMRIGHT;
        if (leftEdge || rightEdge) {
          auto* rect = reinterpret_cast<RECT*>(lParam);
          const LONG minWinW =
              computeDirectResizeMinWinWidthPx(hwnd, state->directResizeMinContentWidthDip);
          if (minWinW > 0 && (rect->right - rect->left) < minWinW) {
            if (leftEdge) {
              rect->left = rect->right - minWinW;
            } else {
              rect->right = rect->left + minWinW;
            }
            clamped = true;
          }
        }
      }
      LRESULT base = DefSubclassProc(hwnd, msg, wParam, lParam);
      return clamped ? TRUE : base;
    }

    case kWmStartNativeDrag: {
      state->nativeDragPending = false;
      if (IsWindow(hwnd) && !IsIconic(hwnd) && !IsZoomed(hwnd) && isPrimaryMouseButtonDown()) {
        ReleaseCapture();
        POINT pt{};
        GetCursorPos(&pt);
        DefWindowProcW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(pt.x, pt.y));
      }
      // Re-lookup in g_states in case WM_NCDESTROY or detach ran during the modal drag loop.
      auto it = g_states.find(hwnd);
      if (it != g_states.end() && it->second) {
        emitEvent(it->second, "native-drag-end");
      }
      return 0;
    }

    case WM_NCDESTROY: {
      g_states.erase(hwnd);
      cleanupSubclassState(hwnd, state, true);
      return DefSubclassProc(hwnd, msg, wParam, lParam);
    }

    default:
      break;
  }

  return DefSubclassProc(hwnd, msg, wParam, lParam);
}

static bool extractHwndFromBuffer(napi_env env, napi_value val, HWND* outHwnd) {
  void* data = nullptr;
  size_t len = 0;
  if (g_napi.get_buffer_info(env, val, &data, &len) != napi_ok || !data || len < sizeof(HWND)) {
    return false;
  }
  HWND hwnd = nullptr;
  std::memcpy(&hwnd, data, sizeof(HWND));
  if (!hwnd || !IsWindow(hwnd)) {
    return false;
  }
  *outHwnd = hwnd;
  return true;
}

static napi_value makeBool(napi_env env, bool value) {
  napi_value result = nullptr;
  g_napi.get_boolean(env, value, &result);
  return result;
}

static napi_value makeUndefined(napi_env env) {
  napi_value result = nullptr;
  g_napi.get_undefined(env, &result);
  return result;
}

static napi_value attachMaximizeHitTest(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 2) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }

  auto existing = g_states.find(hwnd);
  if (existing != g_states.end()) {
    SubclassState* oldState = existing->second;
    g_states.erase(existing);
    cleanupSubclassState(hwnd, oldState, true);
  }

  napi_value asyncName = nullptr;
  if (g_napi.create_string_utf8(env, "WinSnapHitTestCallback", NAPI_AUTO_LENGTH, &asyncName) !=
      napi_ok) {
    return makeBool(env, false);
  }

  auto* state = new SubclassState();
  state->hwnd = hwnd;

  if (g_napi.create_threadsafe_function(env,
                                        argv[1],
                                        nullptr,
                                        asyncName,
                                        0,
                                        1,
                                        nullptr,
                                        nullptr,
                                        nullptr,
                                        callJsEvent,
                                        &state->tsfn) != napi_ok) {
    delete state;
    return makeBool(env, false);
  }
  g_napi.unref_threadsafe_function(env, state->tsfn);

  if (!SetWindowSubclass(hwnd, SnapSubclassProc, kSnapSubclassId, reinterpret_cast<DWORD_PTR>(state))) {
    g_napi.release_threadsafe_function(state->tsfn, napi_tsfn_abort);
    state->tsfn = nullptr;
    delete state;
    return makeBool(env, false);
  }

  g_states[hwnd] = state;
  ensureChildSubclasses(state);
  return makeBool(env, true);
}

static napi_value setMaximizeHitRect(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 6) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }
  auto it = g_states.find(hwnd);
  if (it == g_states.end()) {
    return makeBool(env, false);
  }
  double rightOffsetDip = 0.0;
  double topDip = 0.0;
  double widthDip = 0.0;
  double heightDip = 0.0;
  bool enabled = false;
  if (g_napi.get_value_double(env, argv[1], &rightOffsetDip) != napi_ok ||
      g_napi.get_value_double(env, argv[2], &topDip) != napi_ok ||
      g_napi.get_value_double(env, argv[3], &widthDip) != napi_ok ||
      g_napi.get_value_double(env, argv[4], &heightDip) != napi_ok ||
      g_napi.get_value_bool(env, argv[5], &enabled) != napi_ok) {
    return makeBool(env, false);
  }

  SubclassState* state = it->second;
  ensureChildSubclasses(state);
  state->rightOffsetDip = rightOffsetDip > 0.0 ? rightOffsetDip : 0.0;
  state->topDip = topDip > 0.0 ? topDip : 0.0;
  state->widthDip = widthDip > 0.0 ? widthDip : 0.0;
  state->heightDip = heightDip > 0.0 ? heightDip : 0.0;
  state->enabled = enabled && state->widthDip > 0.0 && state->heightDip > 0.0;

  if (!state->enabled) {
    clearInteractionState(state);
  }
  return makeBool(env, true);
}

static napi_value detachMaximizeHitTest(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return makeBool(env, false);
  }
  void* data = nullptr;
  size_t len = 0;
  if (g_napi.get_buffer_info(env, argv[0], &data, &len) != napi_ok || !data || len < sizeof(HWND)) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  std::memcpy(&hwnd, data, sizeof(HWND));
  if (!hwnd) {
    return makeBool(env, false);
  }
  auto it = g_states.find(hwnd);
  if (it == g_states.end()) {
    return makeBool(env, false);
  }
  SubclassState* state = it->second;
  g_states.erase(it);
  cleanupSubclassState(hwnd, state, true);
  return makeBool(env, true);
}

static napi_value setTopDragBand(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 5) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }
  auto it = g_states.find(hwnd);
  if (it == g_states.end()) {
    return makeBool(env, false);
  }
  double heightDip = 0.0;
  double leftMarginDip = 0.0;
  double rightMarginDip = 0.0;
  bool enabled = false;
  if (g_napi.get_value_double(env, argv[1], &heightDip) != napi_ok ||
      g_napi.get_value_double(env, argv[2], &leftMarginDip) != napi_ok ||
      g_napi.get_value_double(env, argv[3], &rightMarginDip) != napi_ok ||
      g_napi.get_value_bool(env, argv[4], &enabled) != napi_ok) {
    return makeBool(env, false);
  }

  SubclassState* state = it->second;
  ensureChildSubclasses(state);
  state->topDragHeightDip = heightDip > 0.0 ? heightDip : 0.0;
  state->topDragLeftMarginDip = leftMarginDip > 0.0 ? leftMarginDip : 0.0;
  state->topDragRightMarginDip = rightMarginDip > 0.0 ? rightMarginDip : 0.0;
  state->topDragEnabled = enabled && state->topDragHeightDip > 0.0;
  return makeBool(env, true);
}

static napi_value setDirectResizeMinContentWidth(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 2) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }
  auto it = g_states.find(hwnd);
  if (it == g_states.end() || !it->second) {
    return makeBool(env, false);
  }
  double minContentWidthDip = 0.0;
  if (g_napi.get_value_double(env, argv[1], &minContentWidthDip) != napi_ok ||
      !std::isfinite(minContentWidthDip) || minContentWidthDip > 10000.0) {
    return makeBool(env, false);
  }
  it->second->directResizeMinContentWidthDip =
      minContentWidthDip > 0.0 ? minContentWidthDip : 0.0;
  return makeBool(env, true);
}

static bool armClientMouseLeave(HWND target) {
  if (!target) return false;
  TRACKMOUSEEVENT tme{};
  tme.cbSize = sizeof(TRACKMOUSEEVENT);
  tme.dwFlags = TME_LEAVE;
  tme.hwndTrack = target;
  return TrackMouseEvent(&tme) != FALSE;
}

static void finalizeCursorWatchCtx(napi_env /*env*/, void* finalize_data, void* finalize_hint) {
  auto* ctx = static_cast<CursorWatchCallbackCtx*>(finalize_data ? finalize_data : finalize_hint);
  delete ctx;
}

static void callCursorJs(napi_env env, napi_value js_callback, void* context, void* /*data*/) {
  auto* ctx = static_cast<CursorWatchCallbackCtx*>(context);
  if (!ctx) return;
  auto it = g_cursorStates.find(ctx->hwnd);
  if (it == g_cursorStates.end() || !it->second || it->second->generation != ctx->generation) {
    return;
  }
  it->second->notifyPending = false;
  if (!env || !js_callback) return;
  napi_value undefined = nullptr;
  if (g_napi.get_undefined(env, &undefined) != napi_ok) return;
  g_napi.call_function(env, undefined, js_callback, 0, nullptr, nullptr);
}

static void emitCursorWatchNow(CursorWatchState* state) {
  if (!state || !state->tsfn) return;
  if (state->trailingTimerArmed && IsWindow(state->hwnd)) {
    KillTimer(state->hwnd, kCursorThrottleTimerId);
    state->trailingTimerArmed = false;
  }
  state->lastNotifyTick = GetTickCount64();
  if (state->notifyPending) return;
  state->notifyPending = true;
  if (g_napi.call_threadsafe_function(state->tsfn, nullptr, napi_tsfn_nonblocking) != napi_ok) {
    state->notifyPending = false;
  }
}

static void notifyCursorWatch(CursorWatchState* state, bool immediate) {
  if (!state || !state->tsfn) return;
  if (immediate) {
    emitCursorWatchNow(state);
    return;
  }
  const ULONGLONG now = GetTickCount64();
  const ULONGLONG elapsed =
      now >= state->lastNotifyTick ? (now - state->lastNotifyTick) : kCursorNotifyMinIntervalMs;
  if (elapsed >= kCursorNotifyMinIntervalMs) {
    emitCursorWatchNow(state);
    return;
  }
  if (!state->trailingTimerArmed && IsWindow(state->hwnd)) {
    const ULONGLONG remaining = kCursorNotifyMinIntervalMs - elapsed;
    const UINT delayMs = remaining > 1 ? static_cast<UINT>(remaining) : 1u;
    if (SetTimer(state->hwnd, kCursorThrottleTimerId, delayMs, nullptr) != 0) {
      state->trailingTimerArmed = true;
    }
  }
}

static LRESULT CALLBACK ChildCursorWatchProc(HWND hwnd,
                                             UINT msg,
                                             WPARAM wParam,
                                             LPARAM lParam,
                                             UINT_PTR /*uIdSubclass*/,
                                             DWORD_PTR dwRefData) {
  auto* state = reinterpret_cast<CursorWatchState*>(dwRefData);
  if (!state) {
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  switch (msg) {
    case WM_MOUSEMOVE: {
      if (!IsChild(state->hwnd, hwnd)) break;
      if (state->armedLeaveChildren.find(hwnd) == state->armedLeaveChildren.end() &&
          armClientMouseLeave(hwnd)) {
        state->armedLeaveChildren.insert(hwnd);
      }
      notifyCursorWatch(state, false);
      break;
    }

    case WM_MOUSELEAVE: {
      state->armedLeaveChildren.erase(hwnd);
      if (!IsChild(state->hwnd, hwnd)) break;
      notifyCursorWatch(state, true);
      break;
    }

    case WM_NCDESTROY: {
      state->childHwnds.erase(hwnd);
      state->armedLeaveChildren.erase(hwnd);
      RemoveWindowSubclass(hwnd, ChildCursorWatchProc, kChildCursorWatchSubclassId);
      return DefSubclassProc(hwnd, msg, wParam, lParam);
    }

    default:
      break;
  }

  return DefSubclassProc(hwnd, msg, wParam, lParam);
}

static bool attachChildCursorWatch(CursorWatchState* state, HWND child) {
  if (!state || !child || child == state->hwnd || !IsWindow(child)) return false;
  if (!IsChild(state->hwnd, child)) return false;
  if (GetWindowThreadProcessId(child, nullptr) != GetCurrentThreadId()) return false;
  if (state->childHwnds.find(child) != state->childHwnds.end()) return false;
  if (SetWindowSubclass(child,
                        ChildCursorWatchProc,
                        kChildCursorWatchSubclassId,
                        reinterpret_cast<DWORD_PTR>(state))) {
    state->childHwnds.insert(child);
    return true;
  }
  return false;
}

struct ChildCursorEnumCtx {
  CursorWatchState* state = nullptr;
  bool attachedAny = false;
};

static BOOL CALLBACK enumChildCursorWatchProc(HWND child, LPARAM lParam) {
  auto* ctx = reinterpret_cast<ChildCursorEnumCtx*>(lParam);
  if (ctx && attachChildCursorWatch(ctx->state, child)) {
    ctx->attachedAny = true;
  }
  return TRUE;
}

static bool ensureChildCursorWatches(CursorWatchState* state) {
  if (!state || !state->hwnd || !IsWindow(state->hwnd)) return false;
  ChildCursorEnumCtx ctx{state, false};
  EnumChildWindows(state->hwnd, enumChildCursorWatchProc, reinterpret_cast<LPARAM>(&ctx));
  return ctx.attachedAny;
}

static void stopChildCursorRescanTimer(CursorWatchState* state) {
  if (!state) return;
  if (state->childRescanTimerArmed && IsWindow(state->hwnd)) {
    KillTimer(state->hwnd, kCursorChildRescanTimerId);
  }
  state->childRescanTimerArmed = false;
  state->childRescanStage = 0;
}

static void armNextChildCursorRescan(CursorWatchState* state) {
  if (!state || !IsWindow(state->hwnd)) return;
  constexpr size_t kStageCount =
      sizeof(kCursorChildRescanDelaysMs) / sizeof(kCursorChildRescanDelaysMs[0]);
  if (state->childRescanStage >= kStageCount) {
    stopChildCursorRescanTimer(state);
    return;
  }
  const UINT delayMs = kCursorChildRescanDelaysMs[state->childRescanStage++];
  if (SetTimer(state->hwnd, kCursorChildRescanTimerId, delayMs, nullptr) != 0) {
    state->childRescanTimerArmed = true;
  } else {
    state->childRescanTimerArmed = false;
  }
}

static void rescanChildCursorWatches(CursorWatchState* state, bool notifyIfAttached) {
  if (!state || !state->hwnd || !IsWindow(state->hwnd)) return;
  const bool attachedAny = ensureChildCursorWatches(state);
  if (notifyIfAttached && attachedAny) {
    notifyCursorWatch(state, true);
  }
}

static void scheduleChildCursorRescan(CursorWatchState* state, bool notifyIfAttached) {
  if (!state || !state->hwnd || !IsWindow(state->hwnd)) return;
  rescanChildCursorWatches(state, notifyIfAttached);
  if (!state->childRescanTimerArmed) {
    state->childRescanStage = 0;
    armNextChildCursorRescan(state);
  }
}

static LRESULT CALLBACK CursorWatchProc(HWND hwnd,
                                        UINT msg,
                                        WPARAM wParam,
                                        LPARAM lParam,
                                        UINT_PTR uIdSubclass,
                                        DWORD_PTR dwRefData);

static void cleanupCursorWatchState(HWND hwnd, CursorWatchState* state, bool removeSubclass) {
  if (!state) return;
  if (state->trailingTimerArmed && IsWindow(hwnd)) {
    KillTimer(hwnd, kCursorThrottleTimerId);
    state->trailingTimerArmed = false;
  }
  stopChildCursorRescanTimer(state);
  for (HWND child : state->childHwnds) {
    if (IsWindow(child)) {
      RemoveWindowSubclass(child, ChildCursorWatchProc, kChildCursorWatchSubclassId);
    }
  }
  state->childHwnds.clear();
  state->armedLeaveChildren.clear();
  if (removeSubclass && IsWindow(hwnd)) {
    RemoveWindowSubclass(hwnd, CursorWatchProc, kCursorWatchSubclassId);
  }
  if (state->tsfn) {
    g_napi.release_threadsafe_function(state->tsfn, napi_tsfn_abort);
    state->tsfn = nullptr;
  }
  delete state;
}

static LRESULT CALLBACK CursorWatchProc(HWND hwnd,
                                        UINT msg,
                                        WPARAM wParam,
                                        LPARAM lParam,
                                        UINT_PTR /*uIdSubclass*/,
                                        DWORD_PTR dwRefData) {
  auto* state = reinterpret_cast<CursorWatchState*>(dwRefData);
  if (!state) {
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  switch (msg) {
    case WM_MOUSEMOVE: {
      if (!state->clientLeaveArmed && armClientMouseLeave(hwnd)) {
        state->clientLeaveArmed = true;
      }
      notifyCursorWatch(state, false);
      break;
    }

    case WM_NCMOUSEMOVE: {
      if (!state->ncLeaveArmed) {
        armNcMouseLeave(hwnd);
        state->ncLeaveArmed = true;
      }
      notifyCursorWatch(state, false);
      break;
    }

    case WM_SETCURSOR: {
      if (HIWORD(lParam) == WM_MOUSEMOVE) {
        HWND target = reinterpret_cast<HWND>(wParam);
        if (target && target != hwnd && state->childHwnds.find(target) == state->childHwnds.end()) {
          attachChildCursorWatch(state, target);
        }
        notifyCursorWatch(state, false);
      }
      break;
    }

    case WM_MOUSELEAVE: {
      state->clientLeaveArmed = false;
      notifyCursorWatch(state, true);
      break;
    }

    case WM_NCMOUSELEAVE: {
      state->ncLeaveArmed = false;
      notifyCursorWatch(state, true);
      break;
    }

    case WM_TIMER: {
      if (wParam == kCursorThrottleTimerId) {
        emitCursorWatchNow(state);
        return 0;
      }
      if (wParam == kCursorChildRescanTimerId) {
        rescanChildCursorWatches(state, true);
        armNextChildCursorRescan(state);
        return 0;
      }
      break;
    }

    case WM_SHOWWINDOW: {
      if (wParam != FALSE) {
        scheduleChildCursorRescan(state, true);
      }
      break;
    }

    case WM_ACTIVATE: {
      if (LOWORD(wParam) != WA_INACTIVE) {
        scheduleChildCursorRescan(state, true);
      }
      break;
    }

    case WM_SETFOCUS: {
      scheduleChildCursorRescan(state, true);
      break;
    }

    case WM_SIZE: {
      if (wParam == SIZE_MINIMIZED) {
        state->wasIconic = true;
        state->armedLeaveChildren.clear();
        stopChildCursorRescanTimer(state);
      } else if ((wParam == SIZE_RESTORED || wParam == SIZE_MAXIMIZED) && state->wasIconic) {
        state->wasIconic = false;
        scheduleChildCursorRescan(state, true);
      }
      break;
    }

    case WM_WINDOWPOSCHANGED: {
      if (lParam != 0) {
        const auto* wp = reinterpret_cast<const WINDOWPOS*>(lParam);
        if ((wp->flags & SWP_SHOWWINDOW) != 0) {
          scheduleChildCursorRescan(state, true);
        }
      }
      break;
    }

    case WM_PARENTNOTIFY: {
      if (LOWORD(wParam) == WM_CREATE && lParam) {
        attachChildCursorWatch(state, reinterpret_cast<HWND>(lParam));
      }
      break;
    }

    case WM_NCDESTROY: {
      g_cursorStates.erase(hwnd);
      cleanupCursorWatchState(hwnd, state, true);
      return DefSubclassProc(hwnd, msg, wParam, lParam);
    }

    default:
      break;
  }

  return DefSubclassProc(hwnd, msg, wParam, lParam);
}

static napi_value isWindowArranged(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return makeUndefined(env);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeUndefined(env);
  }
  fn_IsWindowArranged proc = getIsWindowArrangedProc();
  if (!proc) {
    return makeUndefined(env);
  }
  return makeBool(env, proc(hwnd) != FALSE);
}

static bool setNamedDouble(napi_env env, napi_value obj, const char* name, double value) {
  napi_value num = nullptr;
  if (g_napi.create_double(env, value, &num) != napi_ok || !num) {
    return false;
  }
  return g_napi.set_named_property(env, obj, name, num) == napi_ok;
}

static bool setNamedBool(napi_env env, napi_value obj, const char* name, bool value) {
  napi_value flag = makeBool(env, value);
  if (!flag) {
    return false;
  }
  return g_napi.set_named_property(env, obj, name, flag) == napi_ok;
}

static napi_value getWindowFrameBounds(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return makeUndefined(env);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeUndefined(env);
  }
  if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) {
    return makeUndefined(env);
  }
  fn_DwmGetWindowAttribute dwmGetAttr = getDwmGetWindowAttributeProc();
  if (!dwmGetAttr) {
    return makeUndefined(env);
  }
  RECT winRect{};
  if (!GetWindowRect(hwnd, &winRect)) {
    return makeUndefined(env);
  }
  RECT extRect{};
  if (FAILED(dwmGetAttr(hwnd, kDwmwaExtendedFrameBounds, &extRect, sizeof(extRect)))) {
    return makeUndefined(env);
  }
  const LONG winW = winRect.right - winRect.left;
  const LONG winH = winRect.bottom - winRect.top;
  const LONG extW = extRect.right - extRect.left;
  const LONG extH = extRect.bottom - extRect.top;
  if (winW <= 0 || winH <= 0 || extW <= 0 || extH <= 0) {
    return makeUndefined(env);
  }

  const LONG dwmLeftPx = extRect.left - winRect.left;
  const LONG dwmTopPx = extRect.top - winRect.top;
  const LONG dwmRightPx = winRect.right - extRect.right;
  const LONG dwmBottomPx = winRect.bottom - extRect.bottom;
  if (dwmLeftPx < 0 || dwmTopPx < 0 || dwmRightPx < 0 || dwmBottomPx < 0) {
    // Reject frames where DWM extended bounds lag behind GetWindowRect during live drags.
    return makeUndefined(env);
  }

  const UINT dpi = getWindowDpi(hwnd);
  const bool isZoomed = IsZoomed(hwnd) != FALSE;
  const LONG maxInsetPx =
      maxLong(32, static_cast<LONG>((static_cast<LONGLONG>(dpi) * 32 + 48) / 96));
  if (dwmLeftPx > maxInsetPx || dwmTopPx > maxInsetPx || dwmRightPx > maxInsetPx ||
      dwmBottomPx > maxInsetPx) {
    return makeUndefined(env);
  }
  if (absDiffLong(dwmLeftPx, dwmRightPx) > 2) {
    // Left and right DWM shadow borders are symmetric; asymmetry indicates 1-frame DWM drag lag.
    return makeUndefined(env);
  }
  const LONG maxTopPx =
      isZoomed ? maxInsetPx
               : maxLong(4, static_cast<LONG>((static_cast<LONGLONG>(dpi) * 2 + 48) / 96));
  if (dwmTopPx > maxTopPx) {
    return makeUndefined(env);
  }

  napi_value result = nullptr;
  if (g_napi.create_object(env, &result) != napi_ok || !result) {
    return makeUndefined(env);
  }
  if (!setNamedDouble(env, result, "winLeft", static_cast<double>(winRect.left)) ||
      !setNamedDouble(env, result, "winTop", static_cast<double>(winRect.top)) ||
      !setNamedDouble(env, result, "winRight", static_cast<double>(winRect.right)) ||
      !setNamedDouble(env, result, "winBottom", static_cast<double>(winRect.bottom)) ||
      !setNamedDouble(env, result, "extLeft", static_cast<double>(extRect.left)) ||
      !setNamedDouble(env, result, "extTop", static_cast<double>(extRect.top)) ||
      !setNamedDouble(env, result, "extRight", static_cast<double>(extRect.right)) ||
      !setNamedDouble(env, result, "extBottom", static_cast<double>(extRect.bottom)) ||
      !setNamedDouble(env, result, "dpi", static_cast<double>(dpi)) ||
      !setNamedBool(env, result, "isZoomed", isZoomed)) {
    return makeUndefined(env);
  }
  return result;
}

static napi_value moveWindowByDelta(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 3) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }
  if (IsIconic(hwnd) || IsZoomed(hwnd)) {
    return makeBool(env, false);
  }
  double dx = 0.0;
  double dy = 0.0;
  if (g_napi.get_value_double(env, argv[1], &dx) != napi_ok ||
      g_napi.get_value_double(env, argv[2], &dy) != napi_ok ||
      !std::isfinite(dx) || !std::isfinite(dy) ||
      dx < -1000000.0 || dx > 1000000.0 || dy < -1000000.0 || dy > 1000000.0) {
    return makeBool(env, false);
  }
  RECT winRect{};
  if (!GetWindowRect(hwnd, &winRect)) {
    return makeBool(env, false);
  }
  const int nextX = static_cast<int>(winRect.left) + static_cast<int>(std::llround(dx));
  const int nextY = static_cast<int>(winRect.top) + static_cast<int>(std::llround(dy));
  const BOOL ok = SetWindowPos(
      hwnd,
      nullptr,
      nextX,
      nextY,
      0,
      0,
      SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  return makeBool(env, ok != FALSE);
}

static napi_value isSecondaryMouseButtonPressed(napi_env env, napi_callback_info /*info*/) {
  return makeBool(env, isSecondaryMouseButtonDown());
}

static napi_value isShiftKeyPressed(napi_env env, napi_callback_info /*info*/) {
  return makeBool(env, isShiftKeyDown());
}

static napi_value performWindowDrag(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }
  auto it = g_states.find(hwnd);
  if (it == g_states.end() || !it->second) {
    return makeBool(env, false);
  }
  SubclassState* state = it->second;
  if (state->nativeDragPending || IsIconic(hwnd) || IsZoomed(hwnd) || !isPrimaryMouseButtonDown()) {
    return makeBool(env, false);
  }
  state->nativeDragPending = true;
  if (!PostMessageW(hwnd, kWmStartNativeDrag, 0, 0)) {
    state->nativeDragPending = false;
    return makeBool(env, false);
  }
  return makeBool(env, true);
}

static napi_value attachCursorWatch(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 2) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  if (!extractHwndFromBuffer(env, argv[0], &hwnd)) {
    return makeBool(env, false);
  }

  auto existing = g_cursorStates.find(hwnd);
  if (existing != g_cursorStates.end()) {
    CursorWatchState* oldState = existing->second;
    g_cursorStates.erase(existing);
    cleanupCursorWatchState(hwnd, oldState, true);
  }

  napi_value asyncName = nullptr;
  if (g_napi.create_string_utf8(env, "WinSnapCursorWatchCallback", NAPI_AUTO_LENGTH, &asyncName) !=
      napi_ok) {
    return makeBool(env, false);
  }

  auto* state = new CursorWatchState();
  state->hwnd = hwnd;
  state->generation = ++g_cursorWatchGen;
  state->wasIconic = IsIconic(hwnd) != FALSE;

  auto* cbCtx = new CursorWatchCallbackCtx{hwnd, state->generation};

  if (g_napi.create_threadsafe_function(env,
                                        argv[1],
                                        nullptr,
                                        asyncName,
                                        1,
                                        1,
                                        cbCtx,
                                        finalizeCursorWatchCtx,
                                        cbCtx,
                                        callCursorJs,
                                        &state->tsfn) != napi_ok) {
    delete cbCtx;
    delete state;
    return makeBool(env, false);
  }
  g_napi.unref_threadsafe_function(env, state->tsfn);

  if (!SetWindowSubclass(
          hwnd, CursorWatchProc, kCursorWatchSubclassId, reinterpret_cast<DWORD_PTR>(state))) {
    g_napi.release_threadsafe_function(state->tsfn, napi_tsfn_abort);
    state->tsfn = nullptr;
    delete state;
    return makeBool(env, false);
  }

  g_cursorStates[hwnd] = state;
  scheduleChildCursorRescan(state, false);
  return makeBool(env, true);
}

static napi_value detachCursorWatch(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1]{};
  if (g_napi.get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return makeBool(env, false);
  }
  void* data = nullptr;
  size_t len = 0;
  if (g_napi.get_buffer_info(env, argv[0], &data, &len) != napi_ok || !data || len < sizeof(HWND)) {
    return makeBool(env, false);
  }
  HWND hwnd = nullptr;
  std::memcpy(&hwnd, data, sizeof(HWND));
  if (!hwnd) {
    return makeBool(env, false);
  }
  auto it = g_cursorStates.find(hwnd);
  if (it == g_cursorStates.end()) {
    return makeBool(env, false);
  }
  CursorWatchState* state = it->second;
  g_cursorStates.erase(it);
  cleanupCursorWatchState(hwnd, state, true);
  return makeBool(env, true);
}

static bool g_cleanupHookRegistered = false;

static void onEnvCleanup(void* /*arg*/) {
  g_cleanupHookRegistered = false;
  while (!g_states.empty()) {
    auto it = g_states.begin();
    HWND hwnd = it->first;
    SubclassState* state = it->second;
    g_states.erase(it);
    cleanupSubclassState(hwnd, state, true);
  }
  while (!g_cursorStates.empty()) {
    auto it = g_cursorStates.begin();
    HWND hwnd = it->first;
    CursorWatchState* state = it->second;
    g_cursorStates.erase(it);
    cleanupCursorWatchState(hwnd, state, true);
  }
}

static void exportFunction(napi_env env, napi_value exports, const char* name, napi_callback fn) {
  napi_value fnVal = nullptr;
  if (g_napi.create_function(env, name, NAPI_AUTO_LENGTH, fn, nullptr, &fnVal) == napi_ok &&
      fnVal != nullptr) {
    g_napi.set_named_property(env, exports, name, fnVal);
  }
}

extern "C" __declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  if (!initNapiApi()) {
    return exports;
  }
  if (!g_cleanupHookRegistered) {
    g_cleanupHookRegistered = true;
    g_napi.add_env_cleanup_hook(env, onEnvCleanup, nullptr);
  }
  exportFunction(env, exports, "attachMaximizeHitTest", attachMaximizeHitTest);
  exportFunction(env, exports, "setMaximizeHitRect", setMaximizeHitRect);
  exportFunction(env, exports, "detachMaximizeHitTest", detachMaximizeHitTest);
  exportFunction(env, exports, "setTopDragBand", setTopDragBand);
  exportFunction(
      env, exports, "setDirectResizeMinContentWidth", setDirectResizeMinContentWidth);
  exportFunction(env, exports, "isWindowArranged", isWindowArranged);
  exportFunction(env, exports, "getWindowFrameBounds", getWindowFrameBounds);
  exportFunction(env, exports, "moveWindowByDelta", moveWindowByDelta);
  exportFunction(env, exports, "isSecondaryMouseButtonPressed", isSecondaryMouseButtonPressed);
  exportFunction(env, exports, "isShiftKeyPressed", isShiftKeyPressed);
  exportFunction(env, exports, "performWindowDrag", performWindowDrag);
  exportFunction(env, exports, "attachCursorWatch", attachCursorWatch);
  exportFunction(env, exports, "detachCursorWatch", detachCursorWatch);
  return exports;
}
