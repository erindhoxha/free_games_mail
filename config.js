// Public settings for the signup form. The values below only work on localhost: replace both
// before launch (README.md, "Signup"). The GitHub build refuses to run until you do.
const LOCAL_API = "http://localhost:8787";
const TEST_KEY = "1x00000000000000000000AA"; // Cloudflare's always-passes test key

const SIGNUP_API = "https://freegamesmail-signup.erindhoxha.workers.dev";
const TURNSTILE_SITE_KEY = "0x4AAAAAAGt6dxliX4mhqfJC";

// Shown on the home page: the three Mailjet lists plus the other places people follow us. Updated by hand.
const SUBSCRIBERS = "2K+";

const ready = SIGNUP_API !== LOCAL_API && TURNSTILE_SITE_KEY !== TEST_KEY;

module.exports = { SIGNUP_API, TURNSTILE_SITE_KEY, SUBSCRIBERS, ready };
