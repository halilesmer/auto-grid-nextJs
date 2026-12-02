# Public address of the worker

These rules apply when you set up, change or document the public address of the worker: tunnel, DNS record or domain. Decision 1202-A12.1.2, Halil, 2026-12-02.

| Rule | Reason |
|---|---|
| Put the worker on a subdomain. Do not put it on the root domain. Keep the root domain free. | The root domain can carry the app or a product page later. To move the worker, you change one DNS record. |
| Use a subdomain with one level only: `x7k.example.com`, not `a.b.example.com`. | The free Cloudflare certificate covers only the first level. |
| Use a subdomain that is hard to guess: `x7k`, not `api` or `worker`. | Automatic scans try common names. The API key gives the security. The name only decreases unwanted traffic. |
| Do not write the domain or the subdomain in the repository, the journal, a commit, a PR or a log. Keep the address only in the browser (`localStorage` key `grid-robot-connection`) and on the VPS. | The repository is public (`hooks/RULES.md` §7.4). |
| Before Halil buys a domain, examine two items in the registrar panel: the price, and WHOIS privacy. Halil buys the domain. Claude does not buy it. | Cloudflare sells domains at cost (a `.com` is about 10 USD per year). Personal data must not be in public WHOIS records. |
