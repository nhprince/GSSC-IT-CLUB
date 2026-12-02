import {
  Link,
  useFetcher,
  useLoaderData,
} from "react-router";
import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import type { Route } from "./+types/admin.members.import";

import { cloudflareContext } from "../cloudflare";
import {
  AuthorizationError,
  requirePermission,
} from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";
import {
  commitMemberCsvImport,
  MemberCsvImportError,
  previewMemberCsvImport,
} from "../lib/member-csv-import.server";
import type {
  MemberCsvColumnMapping,
  MemberCsvPreviewResult,
} from "../lib/member-csv-import.server";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_COLUMNS = 32;

function parseHeaderRecord(text: string) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const headers: string[] = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;

  const finishField = () => {
    headers.push(field);
    field = "";
    afterQuote = false;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") {
        finishField();
      } else if (character === "\n" || character === "\r") {
        finishField();
        break;
      } else if (character !== " " && character !== "\t") {
        throw new Error("The header contains characters after a closing quote.");
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) {
        throw new Error("A quoted header must begin with a quote.");
      }
      quoted = true;
    } else if (character === ",") {
      finishField();
    } else if (character === "\n" || character === "\r") {
      finishField();
      break;
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error("The CSV header contains an unterminated quote.");
  if (headers.length === 0 || field.length > 0 || afterQuote) finishField();
  if (headers.length > MAX_COLUMNS) {
    throw new Error(`CSV files may contain at most ${MAX_COLUMNS} columns.`);
  }
  if (headers.length === 0 || headers.every((header) => !header.trim())) {
    throw new Error("The CSV must begin with a header row.");
  }
  return headers;
}

function readMapping(formData: FormData): MemberCsvColumnMapping | null {
  const memberNumber = formData.get("mapMemberNumber");
  const displayName = formData.get("mapDisplayName");
  const department = formData.get("mapDepartment");
  const academicSession = formData.get("mapAcademicSession");
  const joinedAt = formData.get("mapJoinedAt");

  if (
    typeof memberNumber !== "string" ||
    !memberNumber ||
    typeof displayName !== "string" ||
    !displayName
  ) {
    return null;
  }

  return {
    memberNumber,
    displayName,
    ...(typeof department === "string" && department ? { department } : {}),
    ...(typeof academicSession === "string" && academicSession
      ? { academicSession }
      : {}),
    ...(typeof joinedAt === "string" && joinedAt ? { joinedAt } : {}),
  };
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    await requirePermission(env.DB, userId, "members.manage");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to import member records.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  return {
    maxFileBytes: MAX_FILE_BYTES,
    maxRows: 25,
    previewExpiresHours: 24,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    await requirePermission(env.DB, userId, "members.manage");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to import member records.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  const formData = await request.formData();
  const intent = formData.get("_intent");
  const upload = formData.get("csvFile");

  if (!(upload instanceof File) || upload.size === 0) {
    return { kind: "error" as const, error: "Choose a CSV file first." };
  }

  if (upload.size > MAX_FILE_BYTES) {
    return {
      kind: "error" as const,
      error: "CSV files must be 1 MB or smaller.",
    };
  }

  if (!upload.name.toLowerCase().endsWith(".csv")) {
    return {
      kind: "error" as const,
      error: "Upload a file with the .csv extension.",
    };
  }

  const bytes = new Uint8Array(await upload.arrayBuffer());

  try {
    if (intent === "preview") {
      const mapping = readMapping(formData);
      if (!mapping) {
        return {
          kind: "error" as const,
          error: "Map both the member number and display name columns.",
        };
      }

      const result = await previewMemberCsvImport(env.DB, userId, {
        fileName: upload.name,
        bytes,
        mapping,
      });

      return { kind: "preview" as const, result };
    }

    if (intent === "commit") {
      const batchId = formData.get("batchId");
      const checksum = formData.get("checksumSha256");
      const reason = formData.get("commitReason");
      const confirmed = formData.get("confirmRoster") === "yes";

      if (
        typeof batchId !== "string" ||
        typeof checksum !== "string" ||
        typeof reason !== "string" ||
        !reason.trim() ||
        reason.trim().length > 500 ||
        !confirmed
      ) {
        return {
          kind: "error" as const,
          error: "Confirm that this is an approved roster, and provide a commit reason.",
        };
      }

      const result = await commitMemberCsvImport(env.DB, userId, {
        batchId,
        bytes,
        expectedChecksumSha256: checksum,
        confirm: true,
        reason: reason.trim(),
      });

      return { kind: "committed" as const, result };
    }

    return {
      kind: "error" as const,
      error: "Choose Preview or Commit to continue.",
    };
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to import member records.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof MemberCsvImportError) {
      return {
        kind: "error" as const,
        code: error.code,
        error: error.message,
      };
    }
    return {
      kind: "error" as const,
      error: "The CSV operation could not be completed. Check the file and try again.",
    };
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Import member roster · GSSC IT Club" }];
}

function MappingSelect({
  name,
  label,
  headers,
  required = false,
  onChange,
}: {
  name: string;
  label: string;
  headers: string[];
  required?: boolean;
  onChange: () => void;
}) {
  return (
    <label>
      <span>{label}{required ? <i> *</i> : null}</span>
      <select key={headers.join("\u0000")} name={name} defaultValue="" required={required}>
        <option value="">Choose a CSV column</option>
        {!required ? <option value="">Do not import this field</option> : null}
        {headers.map((header, index) => (
          <option key={index} value={header}>
            {header.trim() || `Column ${index + 1}`}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function AdminMemberImport() {
  const loaderData = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [headers, setHeaders] = useState<string[]>([]);
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [previewInvalidated, setPreviewInvalidated] = useState(false);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.kind === "preview") {
      setPreviewInvalidated(false);
    }
  }, [fetcher.state, fetcher.data]);

  const preview: MemberCsvPreviewResult | null =
    fetcher.data?.kind === "preview" && !previewInvalidated
      ? fetcher.data.result
      : null;
  const commitResult =
    fetcher.data?.kind === "committed" ? fetcher.data.result : null;
  const actionError =
    fetcher.data?.kind === "error" ? fetcher.data.error : null;

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    setPreviewInvalidated(true);
    setHeaders([]);
    setHeaderError(null);
    const file = event.currentTarget.files?.[0];
    if (!file) return;

    if (file.size > loaderData.maxFileBytes) {
      setHeaderError("CSV files must be 1 MB or smaller.");
      return;
    }

    try {
      const headerCells = parseHeaderRecord(await file.text());
      setHeaders(headerCells);
    } catch (error) {
      setHeaderError(
        error instanceof Error ? error.message : "Could not read the CSV header.",
      );
    }
  }

  return (
    <main className="shell admin-shell">
      <header className="topbar">
        <Link className="brand" to="/" aria-label="GSSC IT Club platform home">
          <span className="brand-mark">G</span>
          <span className="brand-copy">
            <strong>GSSC IT CLUB</strong>
            <small>Administrative workspace</small>
          </span>
        </Link>
        <span className="admin-access-pill">RESTRICTED · MEMBER OPERATIONS</span>
      </header>

      <div className="admin-breadcrumb">
        <Link to="/admin/members">Member roster</Link>
        <span aria-hidden="true">/</span>
        <span>CSV import</span>
      </div>

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">REVIEWED ROSTER IMPORT</p>
          <h1>Import members</h1>
          <p>Upload only an officer-reviewed list of people already recognized as GSSC IT Club members.</p>
        </div>
      </section>

      <section className="admin-panel member-import-panel">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">STEP 01 · SELECT AND MAP</p>
            <h2>Choose the roster CSV</h2>
          </div>
          <span className="admin-count">Up to 25 rows / batch</span>
        </div>

        <p className="admin-muted">
          The file is parsed in memory. Previews expire after {loaderData.previewExpiresHours} hours.
          Raw CSV rows and the original filename are not stored in the database.
        </p>

        <fetcher.Form
          method="post"
          encType="multipart/form-data"
          className="member-import-form"
        >
          <label className="member-import-file">
            <span>CSV file <i>*</i></span>
            <input
              type="file"
              name="csvFile"
              accept=".csv,text/csv"
              required
              onChange={(event) => void onFileChange(event)}
            />
            <small>UTF-8 CSV · maximum 1 MB · maximum 32 columns · maximum 25 non-empty member rows</small>
          </label>

          {headerError ? <div className="form-error" role="alert">{headerError}</div> : null}

          {headers.length > 0 ? (
            <div className="member-import-mapping">
              <div>
                <p className="eyebrow">COLUMN MAPPING</p>
                <h3>Match each member field</h3>
              </div>
              <div className="member-form-grid">
                <MappingSelect
                  name="mapMemberNumber"
                  label="Member number"
                  headers={headers}
                  required
                  onChange={() => setPreviewInvalidated(true)}
                />
                <MappingSelect
                  name="mapDisplayName"
                  label="Full name"
                  headers={headers}
                  required
                  onChange={() => setPreviewInvalidated(true)}
                />
                <MappingSelect
                  name="mapDepartment"
                  label="Department"
                  headers={headers}
                  onChange={() => setPreviewInvalidated(true)}
                />
                <MappingSelect
                  name="mapAcademicSession"
                  label="Academic session"
                  headers={headers}
                  onChange={() => setPreviewInvalidated(true)}
                />
                <MappingSelect
                  name="mapJoinedAt"
                  label="Joined date"
                  headers={headers}
                  onChange={() => setPreviewInvalidated(true)}
                />
              </div>
              <div className="member-form-actions">
                <button
                  className="button button-primary"
                  type="submit"
                  name="_intent"
                  value="preview"
                  disabled={fetcher.state !== "idle"}
                >
                  {fetcher.state === "submitting" ? "Validating…" : "Preview and validate"}
                </button>
              </div>
            </div>
          ) : null}

          {actionError ? <div className="form-error" role="alert">{actionError}</div> : null}

          {preview ? (
            <section className="member-import-preview" aria-labelledby="member-import-preview-title">
              <div className="admin-panel-heading">
                <div>
                  <p className="eyebrow">STEP 02 · REVIEW</p>
                  <h2 id="member-import-preview-title">Reconciliation summary</h2>
                </div>
                <span className="admin-count">
                  Expires {new Date(preview.expiresAt).toLocaleString("en-GB")}
                </span>
              </div>

              <div className="member-import-stats">
                <div>
                  <strong>{preview.totalRows}</strong>
                  <span>Total rows</span>
                </div>
                <div>
                  <strong>{preview.acceptedRows}</strong>
                  <span>Accepted</span>
                </div>
                <div>
                  <strong>{preview.rejectedRows}</strong>
                  <span>Rejected</span>
                </div>
              </div>

              <p className="member-import-checksum">
                Review ID: <code>{preview.batchId}</code>
              </p>

              {preview.ignoredHeaders.length > 0 ? (
                <p className="admin-muted">
                  Unmapped columns (ignored): {preview.ignoredHeaders.join(", ")}
                </p>
              ) : null}

              {preview.rows.length > 0 ? (
                <div className="roster-table-wrap">
                  <table className="roster-table">
                    <thead>
                      <tr>
                        <th>CSV row</th>
                        <th>Member number</th>
                        <th>Full name</th>
                        <th>Department</th>
                        <th>Session</th>
                        <th>Joined</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((row) => (
                        <tr key={row.rowNumber}>
                          <td>{row.rowNumber}</td>
                          <td>{row.memberNumber}</td>
                          <td>{row.displayName}</td>
                          <td>{row.department ?? "—"}</td>
                          <td>{row.academicSession ?? "—"}</td>
                          <td>{row.joinedAt ? new Date(row.joinedAt).toLocaleDateString("en-GB", { timeZone: "UTC" }) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {preview.rowErrors.length > 0 ? (
                <div className="member-import-errors">
                  <h3>Rows requiring correction</h3>
                  <ul>
                    {preview.rowErrors.map((rowError) => (
                      <li key={rowError.rowNumber}>
                        <strong>Row {rowError.rowNumber}:</strong> {rowError.codes.join(", ")}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {preview.rejectedRows > 0 || preview.acceptedRows === 0 ? (
                <div className="form-error" role="alert">
                  This batch cannot be committed. Correct the CSV and create a fresh preview. Partial imports are not allowed.
                </div>
              ) : (
                <div className="member-import-commit">
                  <p className="eyebrow">STEP 03 · COMMIT</p>
                  <label className="member-decision-confirmation">
                    <span>
                      <input type="checkbox" name="confirmRoster" value="yes" required />
                      I confirm this CSV is an officer-reviewed list of members already recognized by the club.
                    </span>
                  </label>
                  <label>
                    <span>Reason for importing this roster <i>*</i></span>
                    <textarea
                      name="commitReason"
                      maxLength={500}
                      rows={3}
                      required
                      placeholder="Reference the official member list or committee decision."
                    />
                  </label>
                  <input type="hidden" name="batchId" value={preview.batchId} />
                  <input type="hidden" name="checksumSha256" value={preview.checksumSha256} />
                  <div className="member-form-actions">
                    <button
                      className="button button-primary"
                      type="submit"
                      name="_intent"
                      value="commit"
                      disabled={fetcher.state !== "idle"}
                    >
                      {fetcher.state === "submitting" ? "Committing…" : `Commit ${preview.acceptedRows} members`}
                    </button>
                  </div>
                </div>
              )}
            </section>
          ) : null}

          {commitResult ? (
            <section className="member-import-committed" role="status">
              <p className="eyebrow">IMPORT COMMITTED</p>
              <h2>{commitResult.createdMembers} member records created</h2>
              <p>
                Batch {commitResult.batchId} was committed at{" "}
                {new Date(commitResult.committedAt).toLocaleString("en-GB")}.
              </p>
              <Link className="button button-secondary" to="/admin/members">
                Return to member roster
              </Link>
            </section>
          ) : null}
        </fetcher.Form>
      </section>

      <footer className="footer">
        <span>GSSC IT Club · Restricted membership data</span>
        <span>Import previews and commits are audited</span>
      </footer>
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = error instanceof Response ? error.status : 500;
  const title = status === 401
    ? "Sign in required"
    : status === 403
      ? "Restricted area"
      : status === 503
        ? "Authentication unavailable"
        : "CSV import unavailable";
  const message = error instanceof Response
    ? error.statusText || "The CSV import page could not be loaded."
    : "The CSV import page could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · MEMBER OPERATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/admin/members">Return to roster</Link>
    </main>
  );
}
