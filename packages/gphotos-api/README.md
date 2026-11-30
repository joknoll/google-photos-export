# gphotos-api

Client for Google Photos' internal `batchexecute` API, with field tables,
drift checks and recorded fixtures. Used by the extension; transport-agnostic
so it can be reused elsewhere.

```ts
import { GooglePhotosApi } from "gphotos-api";

// `send` runs one RPC and resolves with its decoded payload. On
// photos.google.com, BatchExecuteClient does exactly that.
const api = new GooglePhotosApi((rpcid, data) => client.call(rpcid, data), {
  onIssues: (rpc, issues) => console.warn(rpc, issues),
});
await api.preflight(); // throws ShapeError if Google changed something
const page = await api.timelinePage(undefined, true);
```

## How drift is caught

The API is undocumented and Google changes it without notice. Usually a field
moves to another array position, which would otherwise silently produce
`undefined` values.

- **Field tables** (`src/rpcs.ts`) say where each field lives and what kind of
  value it must be. Required fields that are missing or the wrong kind skip
  the item and are reported; if more than half a page is affected, the call
  throws `ShapeError`.
- **`preflight()`** calls every RPC once on a small sample in strict mode and
  also checks that file names and download URLs are present. The extension
  runs it before every backup.
- **Golden tests** (`test/fixtures.test.ts`) parse every response in
  `fixtures/<rpcid>/` strictly and snapshot the result.
- **Run warnings** in the extension flag patterns such as missing file names,
  no Live Photo videos, or unreadable fields.

## When Google changes something

1. In the extension, open **Compatibility** and click **Run check**. It runs
   against your own library: every RPC is parsed strictly, three sample
   files are downloaded into memory and their real names and sizes (from the
   download) are compared with what the file-info call reported, and capture
   times are compared between library and album responses. When a value
   doesn't match, the check searches the raw response for it and shows the
   new path, e.g. `bulkInfo.item.fileName: [1][3] -> [1][4]`.
2. Click **Save test data** and import it:
   `vpx scripts/import-check.ts ~/Downloads/gphotos-api-check-<date>.json`.
   This writes fixtures and prints a shape diff against the previous ones.
3. Update the path in `src/rpcs.ts`, run `vp test` (`vp test -u` to accept
   snapshot changes), and commit the fixtures with the fix.

For manual digging: `vpx scripts/api-diff.ts` compares the latest two
fixtures of every RPC, and `vpx scripts/api-locate.ts <fixture> <value>`
finds where a value sits.

The same check is available as `checkCompatibility(send, { fetchFile })` for
other transports.

## Fixtures

`fixtures/<rpcid>/<date>.json` holds `{ rpcid, recordedAt, build, request,
response }`. Recorded responses are passed through `sanitize()`: URLs keep
only their host, keys become `KEY_n`, file names `file_n.ext`, other text
`text_n`. Capture times and sizes are kept. Review new fixtures before
committing them. `synthetic.json` files are hand-made.

Upstream: request formats come from
[Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit). A
weekly workflow (`.github/workflows/upstream-watch.yml`) opens an issue when
its API code changes.
