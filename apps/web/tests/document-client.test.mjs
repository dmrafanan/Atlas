import assert from "node:assert/strict";
import test from "node:test";
import { documentUrl, MAX_PDF_BYTES, uploadPdf } from "../app/document-client.ts";

test("rejects invalid files before contacting the server", async () => {
  await assert.rejects(uploadPdf("http://localhost:8000", new File(["x"], "notes.txt")), /PDF file/);
  await assert.rejects(uploadPdf("http://localhost:8000", new File([], "empty.pdf")), /empty/);
  await assert.rejects(uploadPdf("http://localhost:8000",
    new File([new Uint8Array(MAX_PDF_BYTES + 1)], "huge.pdf")), /20 MB/);
});

test("uploads raw PDF with a safely encoded name and returns the server result", async (t) => {
  const file = new File(["%PDF-test"], "My guide & notes.PDF");
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).searchParams.get("filename"), file.name);
    assert.equal(options.method, "POST");
    assert.equal(options.headers["Content-Type"], "application/pdf");
    assert.equal(options.body, file);
    return Response.json({ document: { title: "Guide" }, already_imported: false });
  });
  assert.equal((await uploadPdf("http://localhost:8000", file)).document.title, "Guide");
});

test("shows actionable PDF validation errors", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json(
    { detail: "Page 2 needs OCR before import." }, { status: 422 },
  ));
  await assert.rejects(uploadPdf("http://localhost:8000", new File(["x"], "scan.pdf")), /OCR/);
});

test("does not expose unexpected server failures", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json(
    { detail: "Private server path" }, { status: 500 },
  ));
  await assert.rejects(uploadPdf("http://localhost:8000", new File(["x"], "guide.pdf")),
    /could not be imported/);
});

test("source links retain original page and access scope", () => {
  const url = new URL(documentUrl("pdf-123", 7, "http://localhost:8000", ["employees", "hr"]));
  assert.equal(url.pathname, "/v1/documents/pdf-123/file");
  assert.deepEqual(url.searchParams.getAll("user_groups"), ["employees", "hr"]);
  assert.equal(url.hash, "#page=7");
  assert.equal(documentUrl("demo", 2, null, []), "/documents/demo.pdf#page=2");
});
