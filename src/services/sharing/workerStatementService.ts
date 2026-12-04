import * as FileSystem from "expo-file-system/legacy";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Alert, Share } from "react-native";
import { formatShareStatementSubtitle } from "../../utils/customerStatementHelper";
import type {
  WorkerStatementDailyRow,
  WorkerStatementEntry,
  WorkerStatementSummary,
} from "../../../utils/workerStatement";

export interface WorkerStatementExportInput {
  worker: any;
  currencySymbol: string;
  periodLabel: string;
  entries: WorkerStatementEntry[];
  dailySummaries: WorkerStatementDailyRow[];
  summary: WorkerStatementSummary;
  company?: any;
}

function formatMoney(amount: number, currencySymbol: string): string {
  const num = Number(amount || 0);
  return `${currencySymbol}${Math.abs(num).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBalanceLabel(amount: number, currencySymbol: string): string {
  const num = Number(amount || 0);
  if (Math.abs(num) < 0.01) return `${formatMoney(0, currencySymbol)} (Settled)`;
  return `${formatMoney(num, currencySymbol)} ${num > 0 ? "Due" : "Adv"}`;
}

function formatDateDisplay(d: Date): string {
  if (!d || isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatTimeDisplay(d: Date): string {
  if (!d || isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Formats a concise WhatsApp / text Worker Account Statement.
 */
export function formatWorkerStatementText(input: WorkerStatementExportInput): string {
  const { worker, currencySymbol, periodLabel, entries, summary, company = {} } = input;
  const companyName = company.businessName || company.companyName || company.name || "Business Suite";

  let text = `👷 *WORKER ACCOUNT STATEMENT*\n`;
  text += `🏢 *${companyName}*\n`;
  text += `👤 *Worker:* ${worker?.name || "Worker"} (${worker?.role || "Worker"} • ${worker?.billingSystem || "Wage"})\n`;
  if (worker?.mobile) text += `📞 *Phone:* ${worker.mobile}\n`;
  text += `📅 *Period:* ${periodLabel}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📌 *Opening Balance:* ${formatBalanceLabel(summary.openingBalance, currencySymbol)}\n`;
  text += `🟢 *Earned Wages (+):* +${formatMoney(summary.totalEarned, currencySymbol)}\n`;
  text += `   • Shifts: ${formatMoney(summary.totalAttendanceWages, currencySymbol)} | Load/Unload: ${formatMoney(summary.totalLoadingWages + summary.totalUnloadingWages, currencySymbol)}\n`;
  text += `🔴 *Paid Wages (-):* -${formatMoney(summary.totalPaid, currencySymbol)}\n`;
  if (summary.totalBonuses > 0) {
    text += `⭐ *Bonuses (Separate):* ${formatMoney(summary.totalBonuses, currencySymbol)}\n`;
  }
  text += `💰 *Closing Wage Bal:* ${formatBalanceLabel(summary.closingBalance, currencySymbol)}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📋 *STATEMENT ENTRIES (${entries.length}):*\n\n`;

  entries.forEach((e, idx) => {
    const dtStr = `${formatDateDisplay(e.date)} ${formatTimeDisplay(e.date)}`.trim();
    const shareSub = formatShareStatementSubtitle(e.subtitle, e.method);
    text += `${idx + 1}. [${dtStr}] *${e.title}*\n`;
    if (shareSub) text += `   ${shareSub}\n`;
    if (e.type === "bonus") {
      text += `   Bonus: ${formatMoney(e.bonusAmount, currencySymbol)} (Separate) | Bal: *${formatBalanceLabel(e.runningBalance, currencySymbol)}*\n`;
    } else if (e.type === "order" || e.type === "order_payment") {
      text += `   Order Ref | Bal: *${formatBalanceLabel(e.runningBalance, currencySymbol)}*\n`;
    } else {
      const parts: string[] = [];
      if (e.creditAmount > 0) parts.push(`Earned: +${formatMoney(e.creditAmount, currencySymbol)}`);
      if (e.debitAmount > 0) parts.push(`Paid: -${formatMoney(e.debitAmount, currencySymbol)}`);
      parts.push(`Bal: *${formatBalanceLabel(e.runningBalance, currencySymbol)}*`);
      text += `   ${parts.join(" | ")}\n`;
    }
    if (e.notes) text += `   📝 ${e.notes}\n`;
  });

  text += `\n_Generated via ${companyName}_`;
  return text;
}

/**
 * Generates formal A4 HTML for PDF export or direct printing.
 */
export function generateWorkerStatementHtml(input: WorkerStatementExportInput): string {
  const { worker, currencySymbol, periodLabel, entries, summary, company = {} } = input;

  const companyName = company.businessName || company.companyName || company.name || "Business Suite";
  const companyPhone = company.phone || company.mobile || "";
  const companyAddress = company.address || "";
  const isAdvClosing = summary.closingBalance < 0;

  const rowsHtml =
    entries.length > 0
      ? entries
          .map((e, idx) => {
            const balColor =
              e.runningBalance > 0 ? "#B91C1C" : e.runningBalance < 0 ? "#047857" : "#475569";
            const shareSub = formatShareStatementSubtitle(e.subtitle, e.method);
            const creditDisplay =
              e.creditAmount > 0
                ? `+${formatMoney(e.creditAmount, currencySymbol)}`
                : e.type === "bonus"
                  ? `Bonus ${formatMoney(e.bonusAmount, currencySymbol)}`
                  : "-";
            const debitDisplay =
              e.debitAmount > 0 ? `-${formatMoney(e.debitAmount, currencySymbol)}` : "-";

            return `
              <tr>
                <td style="text-align:center; color:#64748B;">${idx + 1}</td>
                <td>
                  <div style="font-weight:600; color:#0F172A;">${formatDateDisplay(e.date)}</div>
                  <div style="font-size:10px; color:#64748B;">${formatTimeDisplay(e.date)}</div>
                </td>
                <td>
                  <div style="font-weight:700; color:#0F172A;">${escapeHtml(e.title)}</div>
                  ${shareSub ? `<div style="font-size:10px; color:#475569;">${escapeHtml(shareSub)}</div>` : ""}
                  ${e.notes ? `<div style="font-size:10px; color:#64748B; font-style:italic;">${escapeHtml(e.notes)}</div>` : ""}
                </td>
                <td style="text-align:right; font-weight:700; color:${e.creditAmount > 0 ? "#059669" : e.type === "bonus" ? "#D97706" : "#94A3B8"};">
                  ${escapeHtml(creditDisplay)}
                </td>
                <td style="text-align:right; font-weight:700; color:${e.debitAmount > 0 ? "#DC2626" : "#94A3B8"};">
                  ${escapeHtml(debitDisplay)}
                </td>
                <td style="text-align:right; font-weight:800; color:${balColor};">
                  ${escapeHtml(formatBalanceLabel(e.runningBalance, currencySymbol))}
                </td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="6" style="text-align:center; padding:18px; color:#64748B;">No statement entries found for this period.</td></tr>`;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Worker Statement - ${escapeHtml(worker?.name || "Worker")}</title>
  <style>
    @page { margin: 14mm; size: A4 portrait; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    body { color: #0F172A; font-size: 11.5px; line-height: 1.45; padding: 16px; background: #FFFFFF; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 2px solid #E2E8F0; margin-bottom: 16px; }
    .company { font-size: 20px; font-weight: 800; color: #1E3A8A; }
    .sub { font-size: 11px; color: #64748B; margin-top: 2px; }
    .badge { background: #F5F3FF; border: 1px solid #DDD6FE; border-radius: 8px; padding: 8px 12px; text-align: right; }
    .badge-title { font-size: 14px; font-weight: 800; color: #6D28D9; text-transform: uppercase; }
    .party-box { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; gap: 12px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px; background: #F8FAFC; }
    .kpi-label { font-size: 9.5px; font-weight: 700; color: #64748B; text-transform: uppercase; }
    .kpi-val { font-size: 14px; font-weight: 800; margin-top: 3px; }
    .strip { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; background: #F1F5F9; border-radius: 6px; padding: 8px 12px; margin-bottom: 14px; font-size: 11px; color: #334155; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11px; }
    th { background: #F1F5F9; color: #334155; font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 8px; border: 1px solid #E2E8F0; text-align: left; }
    td { padding: 7px 8px; border: 1px solid #E2E8F0; vertical-align: top; }
    tr:nth-child(even) td { background: #F8FAFC; }
    .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #E2E8F0; font-size: 10px; color: #64748B; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="company">${escapeHtml(companyName)}</div>
      ${companyAddress ? `<div class="sub">${escapeHtml(companyAddress)}</div>` : ""}
      ${companyPhone ? `<div class="sub">Phone: ${escapeHtml(companyPhone)}</div>` : ""}
    </div>
    <div class="badge">
      <div class="badge-title">Worker Account Statement</div>
      <div class="sub">Period: ${escapeHtml(periodLabel)}</div>
      <div class="sub">Generated: ${formatDateDisplay(new Date())}</div>
    </div>
  </div>

  <div class="party-box">
    <div>
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Worker Profile</div>
      <div style="font-size:15px; font-weight:800; color:#0F172A;">${escapeHtml(worker?.name || "Worker")}</div>
      <div style="font-size:11px; color:#475569;">${escapeHtml(worker?.role || "Worker")} • ${escapeHtml(worker?.billingSystem || "Wage")}</div>
      ${worker?.mobile ? `<div style="font-size:11px; color:#475569;">Mobile: ${escapeHtml(worker.mobile)}</div>` : ""}
    </div>
    <div style="text-align:right;">
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Wage Account Status</div>
      <div style="font-size:15px; font-weight:800; color:${isAdvClosing ? "#059669" : summary.closingBalance > 0 ? "#DC2626" : "#334155"};">
        ${escapeHtml(formatBalanceLabel(summary.closingBalance, currencySymbol))}
      </div>
      <div style="font-size:10px; color:#475569; margin-top:4px;">Shifts: ${summary.shiftCount} • Production: ${summary.totalBagsProduced} bags</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Opening Balance</div>
      <div class="kpi-val">${escapeHtml(formatBalanceLabel(summary.openingBalance, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#ECFDF5; border-color:#A7F3D0;">
      <div class="kpi-label" style="color:#047857;">Earned Wages (+)</div>
      <div class="kpi-val" style="color:#059669;">+${escapeHtml(formatMoney(summary.totalEarned, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#FEF2F2; border-color:#FECACA;">
      <div class="kpi-label" style="color:#B91C1C;">Paid Wages (-)</div>
      <div class="kpi-val" style="color:#DC2626;">-${escapeHtml(formatMoney(summary.totalPaid, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#F5F3FF; border-color:#DDD6FE;">
      <div class="kpi-label" style="color:#6D28D9;">Closing Balance</div>
      <div class="kpi-val" style="color:#5B21B6;">${escapeHtml(formatBalanceLabel(summary.closingBalance, currencySymbol))}</div>
    </div>
  </div>

  <div class="strip">
    <span><strong>Shifts:</strong> ${escapeHtml(formatMoney(summary.totalAttendanceWages, currencySymbol))}</span>
    <span><strong>Load/Unload:</strong> ${escapeHtml(formatMoney(summary.totalLoadingWages + summary.totalUnloadingWages, currencySymbol))}</span>
    <span><strong>Bonuses (Separate):</strong> ${escapeHtml(formatMoney(summary.totalBonuses, currencySymbol))}</span>
    <span><strong>Brick Orders:</strong> ${escapeHtml(formatMoney(summary.totalOrderValue, currencySymbol))}</span>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:28px; text-align:center;">#</th>
        <th style="width:90px;">Date</th>
        <th>Particulars / Shift / Notes</th>
        <th style="width:92px; text-align:right;">Earned (+)</th>
        <th style="width:92px; text-align:right;">Paid (-)</th>
        <th style="width:105px; text-align:right;">Balance</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer">
    <span>Total Entries: ${entries.length}</span>
    <span>Generated by ${escapeHtml(companyName)}</span>
  </div>
</body>
</html>
  `;
}

export async function exportWorkerStatementPdf(
  input: WorkerStatementExportInput
): Promise<boolean> {
  try {
    const html = generateWorkerStatementHtml(input);
    const printResult = await Print.printToFileAsync({ html, base64: true });

    if (await Sharing.isAvailableAsync()) {
      const safeName = String(input.worker?.name || "Worker").replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `Worker_Statement_${safeName}_${Date.now()}.pdf`;
      const baseDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
      const targetUri = `${baseDir}${filename}`;

      if (printResult.base64) {
        await FileSystem.writeAsStringAsync(targetUri, printResult.base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
      } else {
        await FileSystem.copyAsync({ from: printResult.uri, to: targetUri });
      }

      await Sharing.shareAsync(targetUri, {
        UTI: ".pdf",
        mimeType: "application/pdf",
        dialogTitle: `${input.worker?.name || "Worker"} Account Statement`,
      });
      return true;
    }

    Alert.alert("Sharing Unavailable", `PDF generated at: ${printResult.uri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting worker PDF statement:", err);
    Alert.alert("PDF Export Failed", err?.message || "Could not generate PDF statement.");
    return false;
  }
}

export async function printWorkerStatement(
  input: WorkerStatementExportInput
): Promise<boolean> {
  try {
    const html = generateWorkerStatementHtml(input);
    await Print.printAsync({ html });
    return true;
  } catch (err: any) {
    console.error("Error printing worker statement:", err);
    Alert.alert("Print Error", err?.message || "Could not print statement.");
    return false;
  }
}

export async function exportWorkerStatementCsv(
  input: WorkerStatementExportInput
): Promise<boolean> {
  try {
    const { worker, periodLabel, entries, summary } = input;
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const lines: string[] = [];
    lines.push(`${esc("WORKER ACCOUNT STATEMENT")},${esc(worker?.name || "")}`);
    lines.push(`${esc("Role")},${esc(worker?.role || "")}`);
    lines.push(`${esc("Period")},${esc(periodLabel)}`);
    lines.push(`${esc("Opening Wage Balance")},${summary.openingBalance.toFixed(2)}`);
    lines.push(`${esc("Total Earned Wages (+)")},${summary.totalEarned.toFixed(2)}`);
    lines.push(`${esc("Total Paid Wages (-)")},${summary.totalPaid.toFixed(2)}`);
    lines.push(`${esc("Total Bonuses (Separate)")},${summary.totalBonuses.toFixed(2)}`);
    lines.push(`${esc("Closing Wage Balance")},${summary.closingBalance.toFixed(2)}`);
    lines.push("");

    lines.push(
      [
        esc("Date"),
        esc("Time"),
        esc("Type"),
        esc("Particulars"),
        esc("Details"),
        esc("Earned (+)"),
        esc("Paid (-)"),
        esc("Bonus (Separate)"),
        esc("Running Balance"),
        esc("Notes"),
      ].join(",")
    );

    entries.forEach((e) => {
      lines.push(
        [
          esc(formatDateDisplay(e.date)),
          esc(formatTimeDisplay(e.date)),
          esc(e.type.toUpperCase()),
          esc(e.title),
          esc(e.subtitle || ""),
          e.creditAmount.toFixed(2),
          e.debitAmount.toFixed(2),
          e.bonusAmount.toFixed(2),
          e.runningBalance.toFixed(2),
          esc(e.notes || ""),
        ].join(",")
      );
    });

    const safeName = String(worker?.name || "Worker").replace(/[^a-zA-Z0-9_-]/g, "_");
    const filename = `Worker_Statement_${safeName}_${Date.now()}.csv`;
    const targetUri = `${FileSystem.documentDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(targetUri, lines.join("\n"), {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(targetUri, {
        UTI: "public.comma-separated-values-text",
        mimeType: "text/csv",
        dialogTitle: `${worker?.name || "Worker"} Statement CSV`,
      });
      return true;
    }

    Alert.alert("CSV Created", `Saved to ${targetUri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting worker CSV statement:", err);
    Alert.alert("CSV Export Failed", err?.message || "Could not create CSV file.");
    return false;
  }
}

export async function shareWorkerStatementText(
  input: WorkerStatementExportInput
): Promise<boolean> {
  try {
    const message = formatWorkerStatementText(input);
    await Share.share({
      message,
      title: `${input.worker?.name || "Worker"} Account Statement`,
    });
    return true;
  } catch (err: any) {
    console.error("Error sharing worker statement text:", err);
    Alert.alert("Share Error", err?.message || "Could not share statement.");
    return false;
  }
}
