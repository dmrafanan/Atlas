export const MAX_PDF_BYTES = 20 * 1024 * 1024;

export async function uploadPdf(apiBase: string, file: File): Promise<{
  document: { title: string; document_id: string };
  already_imported: boolean;
}> {
  if (!/\.pdf$/i.test(file.name)) throw new Error("Choose a PDF file.");
  if (file.size === 0) throw new Error("This PDF is empty.");
  if (file.size > MAX_PDF_BYTES) throw new Error("Choose a PDF smaller than 20 MB.");

  let response: Response;
  try {
    response = await fetch(
      `${apiBase}/v1/documents/import?${new URLSearchParams({ filename: file.name })}`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/pdf" },
        body: file,
        signal: AbortSignal.timeout(120000),
      },
    );
  } catch {
    throw new Error(
      "The import service could not be reached in time. Try uploading again; duplicates are skipped.",
    );
  }
  if (!response.ok) {
    let detail = "This PDF could not be imported. Please try again.";
    if ([403, 413, 415, 422].includes(response.status)) {
      const payload = await response.json().catch(() => null);
      if (payload && typeof payload === "object" && "detail" in payload &&
          typeof payload.detail === "string") detail = payload.detail;
    }
    throw new Error(detail);
  }
  return response.json();
}

export function documentUrl(
  documentId: string,
  page: number,
  apiBase: string | null,
  groups: string[],
): string {
  if (apiBase) {
    const params = new URLSearchParams();
    groups.forEach((group) => params.append("user_groups", group));
    return `${apiBase}/v1/documents/${encodeURIComponent(documentId)}/file?${params}#page=${page}`;
  }
  return `/documents/${encodeURIComponent(documentId)}.pdf#page=${page}`;
}
