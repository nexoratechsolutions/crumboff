//! CrumbOff core logic — Rust mirror of `src/shared/domain.js` (pure parts).
//!
//! Two faces:
//!  * `rlib` — normal Rust functions, unit-tested with `cargo test`.
//!  * `cdylib` (wasm32) — a tiny raw-ABI bridge (see BRIDGE CONTRACT below)
//!    so the extension can bulk-filter cookie domains with ONE
//!    JS<->WASM boundary crossing instead of one call per cookie.
//!
//! BRIDGE CONTRACT (version 1):
//!  * `crumboff_bridge_version() -> u32` — contract version, must be 1.
//!  * `crumboff_alloc(len: u32) -> *mut u8` — allocate `len` bytes (len<=16MiB).
//!  * `crumboff_dealloc(ptr: *mut u8, len: u32)` — free a buffer from alloc.
//!  * `crumboff_filter_cookie_domains(...) -> i32`:
//!    in: host_ptr/len (tab hostname), domain_ptr/len (scope domain, "" in
//!    origin mode), mode (0=origin, 1=domain), list_ptr/len (cookie domains
//!    joined by '\n'), out_ptr/out_cap (buffer for comma-separated indices).
//!    out: bytes written (>=0), or -1 bad input / -2 output buffer too small.
//!  * `crumboff_suggest_registrable(host_ptr/len, out_ptr/out_cap) -> i32`
//!    bytes written, or -1/-2 as above.
//!
//! All strings are UTF-8; invalid UTF-8 is an error (-1), never a panic.
//! Memory is owned by the caller: every alloc must be paired with dealloc.

use std::slice;
use std::str;

const MAX_ALLOC: u32 = 16 * 1024 * 1024;
const MULTI_LABEL_SUFFIXES: &[&str] = &[
    "co.uk",
    "org.uk",
    "ac.uk",
    "gov.uk",
    "com.au",
    "net.au",
    "org.au",
    "co.jp",
    "or.jp",
    "com.br",
    "com.cn",
    "com.tw",
    "co.nz",
    "co.kr",
    "com.sg",
    "com.hk",
    "co.in",
    "com.mx",
    "com.ar",
    "com.co",
    "co.za",
    "com.pl",
    "com.tr",
    "com.sa",
    "co.il",
    // Shared-hosting suffixes (mirror domain.js): the tenant label is
    // the registrable domain, never the shared parent.
    "github.io",
    "gitlab.io",
    "netlify.app",
    "vercel.app",
    "pages.dev",
    "workers.dev",
    "herokuapp.com",
    "firebaseapp.com",
    "web.app",
    "azurewebsites.net",
];

fn strip_dot(domain: &str) -> &str {
    domain.strip_prefix('.').unwrap_or(domain)
}

fn strip_brackets(host: &str) -> &str {
    host.strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host)
}

fn is_ip_or_localhost(host: &str) -> bool {
    host == "localhost" || host.ends_with(".local") || host.contains(':') || {
        let parts: Vec<&str> = host.split('.').collect();
        parts.len() == 4
            && parts
                .iter()
                .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
    }
}

/// Suggest the registrable domain (heuristic; mirrors domain.js). Returns an
/// owned String; inputs are expected already-lowercased hostnames.
pub fn suggest_registrable_domain(hostname: &str) -> String {
    let hostname = strip_brackets(hostname);
    if hostname.is_empty() || is_ip_or_localhost(hostname) {
        return hostname.to_string();
    }
    let labels: Vec<&str> = hostname.split('.').filter(|s| !s.is_empty()).collect();
    if labels.len() <= 2 {
        return hostname.to_string();
    }
    let last2 = format!("{}.{}", labels[labels.len() - 2], labels[labels.len() - 1]);
    if MULTI_LABEL_SUFFIXES.contains(&last2.as_str()) && labels.len() >= 3 {
        return labels[labels.len() - 3..].join(".");
    }
    labels[labels.len() - 2..].join(".")
}

/// Does `cookie_domain` belong to the scope? Hostnames are lowercased here so
/// callers may pass raw values. `mode`: 0 = origin, 1 = domain.
pub fn cookie_in_scope(cookie_domain: &str, hostname: &str, domain: &str, mode: u8) -> bool {
    let lowered = cookie_domain.to_ascii_lowercase();
    let cookie = strip_brackets(strip_dot(&lowered));
    let host_owned = strip_brackets(&hostname.to_ascii_lowercase()).to_string();
    let host = host_owned.as_str();
    if mode == 0 {
        return cookie == host;
    }
    let dom = if domain.is_empty() {
        suggest_registrable_domain(host)
    } else {
        strip_brackets(&domain.to_ascii_lowercase()).to_string()
    };
    let under = |h: &str| h == dom || h.ends_with(&format!(".{}", dom));
    under(host) && under(cookie)
}

// ---------------- WASM bridge (raw ABI) ----------------

fn buf<'a>(ptr: *const u8, len: u32) -> Option<&'a [u8]> {
    if len == 0 {
        return Some(&[]);
    }
    if ptr.is_null() || len > MAX_ALLOC {
        return None;
    }
    Some(unsafe { slice::from_raw_parts(ptr, len as usize) })
}

fn utf8<'a>(ptr: *const u8, len: u32) -> Option<&'a str> {
    str::from_utf8(buf(ptr, len)?).ok()
}

/// Contract version. JS loaders must check this before use.
#[no_mangle]
pub extern "C" fn crumboff_bridge_version() -> u32 {
    1
}

/// Allocate `len` bytes of zeroed memory. Returns null on failure/oversize.
#[no_mangle]
pub extern "C" fn crumboff_alloc(len: u32) -> *mut u8 {
    if len == 0 || len > MAX_ALLOC {
        return std::ptr::null_mut();
    }
    let layout = std::alloc::Layout::from_size_align(len as usize, 1).ok();
    match layout {
        Some(l) => unsafe {
            let p = std::alloc::alloc_zeroed(l);
            if p.is_null() {
                std::ptr::null_mut()
            } else {
                p
            }
        },
        None => std::ptr::null_mut(),
    }
}

/// Free memory previously returned by `crumboff_alloc` with the same len.
/// # Safety (FFI contract): `ptr` must be null or a live allocation from
/// `crumboff_alloc` with exactly this `len`, freed at most once. The JS
/// bridge guarantees this pairing; invalid pointers cause UB by definition
/// of the C ABI, same as `free` in C.
#[no_mangle]
#[allow(clippy::not_unsafe_ptr_arg_deref)]
pub extern "C" fn crumboff_dealloc(ptr: *mut u8, len: u32) {
    if ptr.is_null() || len == 0 || len > MAX_ALLOC {
        return;
    }
    if let Ok(l) = std::alloc::Layout::from_size_align(len as usize, 1) {
        unsafe { std::alloc::dealloc(ptr, l) };
    }
}

/// Bulk-filter cookie domains. See contract above. Returns count written,
/// -1 on invalid input, -2 if `out` buffer too small.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn crumboff_filter_cookie_domains(
    host_ptr: *const u8,
    host_len: u32,
    domain_ptr: *const u8,
    domain_len: u32,
    mode: u8,
    list_ptr: *const u8,
    list_len: u32,
    out_ptr: *mut u8,
    out_cap: u32,
) -> i32 {
    let (host, domain, list) = match (
        utf8(host_ptr, host_len),
        utf8(domain_ptr, domain_len),
        utf8(list_ptr, list_len),
    ) {
        (Some(h), Some(d), Some(l)) => (h, d, l),
        _ => return -1,
    };
    if mode > 1 {
        return -1;
    }
    let mut indices: Vec<u32> = Vec::new();
    for (i, cookie_domain) in list.split('\n').enumerate() {
        if cookie_in_scope(cookie_domain, host, domain, mode) {
            indices.push(i as u32);
        }
    }
    write_indices(&indices, out_ptr, out_cap)
}

/// Suggest registrable domain into caller buffer. Returns bytes written,
/// -1 invalid input, -2 output buffer too small.
#[no_mangle]
pub extern "C" fn crumboff_suggest_registrable(
    host_ptr: *const u8,
    host_len: u32,
    out_ptr: *mut u8,
    out_cap: u32,
) -> i32 {
    let host = match utf8(host_ptr, host_len) {
        Some(h) => h.to_ascii_lowercase(),
        None => return -1,
    };
    let suggested = suggest_registrable_domain(&host);
    write_bytes(suggested.as_bytes(), out_ptr, out_cap)
}

fn write_indices(indices: &[u32], out_ptr: *mut u8, out_cap: u32) -> i32 {
    let text = indices
        .iter()
        .map(|i| i.to_string())
        .collect::<Vec<_>>()
        .join(",");
    write_bytes(text.as_bytes(), out_ptr, out_cap)
    // For indices the return value is "bytes written" per write_bytes; the
    // JS side only needs the text. Keep contract: return byte count >= 0.
}

fn write_bytes(bytes: &[u8], out_ptr: *mut u8, out_cap: u32) -> i32 {
    if out_ptr.is_null() {
        return -1;
    }
    if (bytes.len() as u32) > out_cap {
        return -2;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_ptr, bytes.len());
    }
    bytes.len() as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registrable() {
        assert_eq!(suggest_registrable_domain("www.example.com"), "example.com");
        assert_eq!(
            suggest_registrable_domain("shop.example.co.uk"),
            "example.co.uk"
        );
        assert_eq!(suggest_registrable_domain("example.com"), "example.com");
        assert_eq!(suggest_registrable_domain("localhost"), "localhost");
        assert_eq!(suggest_registrable_domain("127.0.0.1"), "127.0.0.1");
        assert_eq!(
            suggest_registrable_domain("a.b.example.com.au"),
            "example.com.au"
        );
        // Shared-hosting suffixes: tenant label wins, never the parent.
        assert_eq!(
            suggest_registrable_domain("www.alice.github.io"),
            "alice.github.io"
        );
        assert_eq!(
            suggest_registrable_domain("alice.netlify.app"),
            "alice.netlify.app"
        );
        assert_eq!(suggest_registrable_domain("[::1]"), "::1");
    }

    #[test]
    fn scope_origin_exact() {
        assert!(cookie_in_scope(
            "shop.example.com",
            "shop.example.com",
            "",
            0
        ));
        assert!(!cookie_in_scope(".example.com", "shop.example.com", "", 0));
        assert!(!cookie_in_scope(
            "blog.example.com",
            "shop.example.com",
            "",
            0
        ));
        // URL.hostname keeps IPv6 brackets; cookie domains do not.
        assert!(cookie_in_scope("::1", "[::1]", "", 0));
    }

    #[test]
    fn scope_domain_subdomains_and_lookalikes() {
        assert!(cookie_in_scope(
            ".example.com",
            "shop.example.com",
            "example.com",
            1
        ));
        assert!(cookie_in_scope(
            "blog.example.com",
            "shop.example.com",
            "example.com",
            1
        ));
        assert!(!cookie_in_scope(
            "evilexample.com",
            "shop.example.com",
            "example.com",
            1
        ));
        assert!(!cookie_in_scope(
            "example.com.evil.com",
            "shop.example.com",
            "example.com",
            1
        ));
        assert!(!cookie_in_scope(
            "other.test",
            "shop.example.com",
            "example.com",
            1
        ));
    }

    #[test]
    fn bridge_filter_roundtrip() {
        let list = ".example.com\nblog.example.com\nother.test\nshop.example.com";
        let mut out = vec![0u8; 64];
        let n = crumboff_filter_cookie_domains(
            "shop.example.com".as_ptr(),
            16,
            "example.com".as_ptr(),
            11,
            1,
            list.as_ptr(),
            list.len() as u32,
            out.as_mut_ptr(),
            out.len() as u32,
        );
        assert!(n >= 0);
        let text = std::str::from_utf8(&out[..n as usize]).unwrap();
        assert_eq!(text, "0,1,3");
    }

    #[test]
    fn bridge_rejects_bad_mode_and_small_buffer() {
        let mut out = vec![0u8; 2];
        let n = crumboff_filter_cookie_domains(
            "h.test".as_ptr(),
            6,
            "".as_ptr(),
            0,
            9,
            "h.test".as_ptr(),
            6,
            out.as_mut_ptr(),
            2,
        );
        assert_eq!(n, -1);
        let n2 = crumboff_filter_cookie_domains(
            "h.test".as_ptr(),
            6,
            "".as_ptr(),
            0,
            0,
            "h.test".as_ptr(),
            6,
            out.as_mut_ptr(),
            0,
        );
        assert_eq!(n2, -2); // output buffer too small
        let n3 = crumboff_suggest_registrable("www.example.com".as_ptr(), 15, out.as_mut_ptr(), 2);
        assert_eq!(n3, -2);
    }

    #[test]
    fn alloc_dealloc_roundtrip() {
        let p = crumboff_alloc(64);
        assert!(!p.is_null());
        crumboff_dealloc(std::ptr::null_mut(), 0); // must be a safe no-op
        crumboff_dealloc(p, 64);
        assert!(crumboff_alloc(0).is_null());
        assert!(crumboff_alloc(MAX_ALLOC + 1).is_null());
    }
}
