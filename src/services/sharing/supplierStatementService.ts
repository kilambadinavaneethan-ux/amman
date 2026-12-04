import * as FileSystem from "expo-file-system/legacy";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Alert, Share } from "react-native";
import { formatShareStatementSubtitle } from "../../utils/customerStatementHelper";
import type {
  SupplierStatementDailyRow,
  SupplierStatementEntry,
  SupplierStatementSummary,
} from "../../../utils/supplierStatement";

export interface SupplierStatementExportInput {
  supplier: any;
  currencySymbol: string;
  periodLabel: string;
  entries: SupplierStatementEntry[];
  dailySummaries: SupplierStatementDailyRow[];
  summary: SupplierStatementSummary;
  suppliedMaterials?: string[];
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
 * Formats a concise WhatsApp / text Supplier Account Statement.
 */
export function formatSupplierStatementText(input: SupplierStatementExportInput): string {
  const { supplier, currencySymbol, periodLabel, entries, summary, company = {} } = input;
  const companyName = company.businessName || company.companyName || company.name || "Business Suite";

  let text = `🧾 *SUPPLIER ACCOUNT STATEMENT*\n`;
  text += `🏢 *${companyName}*\n`;
  text += `🚚 *Supplier:* ${supplier?.name || "Supplier"}${supplier?.phone ? ` (${supplier.phone})` : ""}\n`;
  text += `📅 *Period:* ${periodLabel}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📌 *Opening Balance:* ${formatBalanceLabel(summary.openingBalance, currencySymbol)}\n`;
  text += `🔴 *Total Billed (+Due):* +${formatMoney(summary.totalCredit, currencySymbol)}\n`;
  text += `🟢 *Paid & Offsets (-):* -${formatMoney(summary.totalDebit, currencySymbol)}\n`;
  if (summary.totalDirectPayouts > 0 || summary.totalOrderOffsets > 0) {
    text += `   • Payouts: ${formatMoney(summary.totalPaidAtPurchase + summary.totalDirectPayouts, currencySymbol)} | Brick Orders: ${formatMoney(summary.totalOrderOffsets, currencySymbol)}\n`;
  }
  text += `💰 *Closing Balance:* ${formatBalanceLabel(summary.closingBalance, currencySymbol)}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📋 *STATEMENT ENTRIES (${entries.length}):*\n\n`;

  entries.forEach((e, idx) => {
    const dtStr = `${formatDateDisplay(e.date)} ${formatTimeDisplay(e.date)}`.trim();
    const shareSub = formatShareStatementSubtitle(e.subtitle, e.paymentMethod);
    text += `${idx + 1}. [${dtStr}] *${e.title}*\n`;
    if (shareSub) text += `   ${shareSub}\n`;
    if (e.type !== "opening") {
      const parts: string[] = [];
      if (e.creditAmount > 0) parts.push(`Billed: +${formatMoney(e.creditAmount, currencySymbol)}`);
      if (e.debitAmount > 0) parts.push(`Paid/Offset: -${formatMoney(e.debitAmount, currencySymbol)}`);
      parts.push(`Bal: *${formatBalanceLabel(e.runningBalance, currencySymbol)}*`);
      text += `   ${parts.join(" | ")}\n`;
    } else {
      text += `   Opening Bal: *${formatBalanceLabel(e.runningBalance, currencySymbol)}*\n`;
    }
    if (e.notes) text += `   📝 ${e.notes}\n`;
  });

  text += `\n_Generated via ${companyName}_`;
  return text;
}

/**
 * Generates formal A4 HTML for PDF export or direct printing.
 */
export function generateSupplierStatementHtml(input: SupplierStatementExportInput): string {
  const {
    supplier,
    currencySymbol,
    periodLabel,
    entries,
    summary,
    suppliedMaterials = [],
    company = {},
  } = input;

  const companyName = company.businessName || company.companyName || company.name || "Business Suite";
  const companyPhone = company.phone || company.mobile || "";
  const companyAddress = company.address || "";
  const isAdvClosing = summary.closingBalance < 0;

  const rowsHtml =
    entries.length > 0
      ? entries
          .map((e, idx) => {
            const isOpening = e.type === "opening";
            const balColor =
              e.runningBalance > 0 ? "#B91C1C" : e.runningBalance < 0 ? "#047857" : "#475569";
            const shareSub = formatShareStatementSubtitle(e.subtitle, e.paymentMethod);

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
                <td style="text-align:right; font-weight:700; color:${!isOpening && e.creditAmount > 0 ? "#DC2626" : "#94A3B8"};">
                  ${!isOpening && e.creditAmount > 0 ? `+${formatMoney(e.creditAmount, currencySymbol)}` : "-"}
                </td>
                <td style="text-align:right; font-weight:700; color:${!isOpening && e.debitAmount > 0 ? "#059669" : "#94A3B8"};">
                  ${!isOpening && e.debitAmount > 0 ? `-${formatMoney(e.debitAmount, currencySymbol)}` : "-"}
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
  <title>Supplier Statement - ${escapeHtml(supplier?.name || "Supplier")}</title>
  <style>
    @page { margin: 14mm; size: A4 portrait; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    body { color: #0F172A; font-size: 11.5px; line-height: 1.45; padding: 16px; background: #FFFFFF; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 2px solid #E2E8F0; margin-bottom: 16px; }
    .company { font-size: 20px; font-weight: 800; color: #1E3A8A; }
    .sub { font-size: 11px; color: #64748B; margin-top: 2px; }
    .badge { background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 8px; padding: 8px 12px; text-align: right; }
    .badge-title { font-size: 14px; font-weight: 800; color: #1D4ED8; text-transform: uppercase; }
    .party-box { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; gap: 12px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px; background: #F8FAFC; }
    .kpi-label { font-size: 9.5px; font-weight: 700; color: #64748B; text-transform: uppercase; }
    .kpi-val { font-size: 14px; font-weight: 800; margin-top: 3px; }
    .strip { display: flex; justify-content: space-between; background: #F1F5F9; border-radius: 6px; padding: 8px 12px; margin-bottom: 14px; font-size: 11px; color: #334155; }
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
      <div class="badge-title">Supplier Account Statement</div>
      <div class="sub">Period: ${escapeHtml(periodLabel)}</div>
      <div class="sub">Generated: ${formatDateDisplay(new Date())}</div>
    </div>
  </div>

  <div class="party-box">
    <div>
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Supplier Account</div>
      <div style="font-size:15px; font-weight:800; color:#0F172A;">${escapeHtml(supplier?.name || "Supplier")}</div>
      ${supplier?.contactPerson ? `<div style="font-size:11px; color:#475569;">Contact: ${escapeHtml(supplier.contactPerson)}</div>` : ""}
      ${supplier?.phone ? `<div style="font-size:11px; color:#475569;">Phone: ${escapeHtml(supplier.phone)}</div>` : ""}
      ${supplier?.address ? `<div style="font-size:11px; color:#64748B;">${escapeHtml(supplier.address)}</div>` : ""}
    </div>
    <div style="text-align:right;">
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Account Status</div>
      <div style="font-size:15px; font-weight:800; color:${isAdvClosing ? "#059669" : summary.closingBalance > 0 ? "#DC2626" : "#334155"};">
        ${escapeHtml(formatBalanceLabel(summary.closingBalance, currencySymbol))}
      </div>
      ${suppliedMaterials.length > 0 ? `<div style="font-size:10px; color:#475569; margin-top:4px;">Materials: ${escapeHtml(suppliedMaterials.join(", "))}</div>` : ""}
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Opening Balance</div>
      <div class="kpi-val">${escapeHtml(formatBalanceLabel(summary.openingBalance, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#FEF2F2; border-color:#FECACA;">
      <div class="kpi-label" style="color:#B91C1C;">Total Billed (+Due)</div>
      <div class="kpi-val" style="color:#DC2626;">+${escapeHtml(formatMoney(summary.totalCredit, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#ECFDF5; border-color:#A7F3D0;">
      <div class="kpi-label" style="color:#047857;">Paid &amp; Orders (-)</div>
      <div class="kpi-val" style="color:#059669;">-${escapeHtml(formatMoney(summary.totalDebit, currencySymbol))}</div>
    </div>
    <div class="kpi" style="background:#EFF6FF; border-color:#BFDBFE;">
      <div class="kpi-label" style="color:#1D4ED8;">Closing Balance</div>
      <div class="kpi-val" style="color:#1E3A8A;">${escapeHtml(formatBalanceLabel(summary.closingBalance, currencySymbol))}</div>
    </div>
  </div>

  <div class="strip">
    <span><strong>Purchases:</strong> ${escapeHtml(formatMoney(summary.totalPurchasesCost, currencySymbol))} (${summary.purchaseCount})</span>
    <span><strong>Direct Payouts:</strong> ${escapeHtml(formatMoney(summary.totalDirectPayouts, currencySymbol))} (${summary.paymentCount})</span>
    <span><strong>Brick Order Offsets:</strong> ${escapeHtml(formatMoney(summary.totalOrderOffsets, currencySymbol))} (${summary.orderCount})</span>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:28px; text-align:center;">#</th>
        <th style="width:90px;">Date</th>
        <th>Particulars / Material / Notes</th>
        <th style="width:92px; text-align:right;">Billed (+Due)</th>
        <th style="width:92px; text-align:right;">Paid / Offset (-)</th>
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

export async function exportSupplierStatementPdf(
  input: SupplierStatementExportInput
): Promise<boolean> {
  try {
    const html = generateSupplierStatementHtml(input);
    const printResult = await Print.printToFileAsync({ html, base64: true });

    if (await Sharing.isAvailableAsync()) {
      const safeName = String(input.supplier?.name || "Supplier").replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `Supplier_Statement_${safeName}_${Date.now()}.pdf`;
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
        dialogTitle: `${input.supplier?.name || "Supplier"} Account Statement`,
      });
      return true;
    }

    Alert.alert("Sharing Unavailable", `PDF generated at: ${printResult.uri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting supplier PDF statement:", err);
    Alert.alert("PDF Export Failed", err?.message || "Could not generate PDF statement.");
    return false;
  }
}

export async function printSupplierStatement(
  input: SupplierStatementExportInput
): Promise<boolean> {
  try {
    const html = generateSupplierStatementHtml(input);
    await Print.printAsync({ html });
    return true;
  } catch (err: any) {
    console.error("Error printing supplier statement:", err);
    Alert.alert("Print Error", err?.message || "Could not print statement.");
    return false;
  }
}

export async function exportSupplierStatementCsv(
  input: SupplierStatementExportInput
): Promise<boolean> {
  try {
    const { supplier, periodLabel, entries, summary } = input;
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const lines: string[] = [];
    lines.push(`${esc("SUPPLIER ACCOUNT STATEMENT")},${esc(supplier?.name || "")}`);
    lines.push(`${esc("Period")},${esc(periodLabel)}`);
    lines.push(`${esc("Opening Balance")},${summary.openingBalance.toFixed(2)}`);
    lines.push(`${esc("Total Billed (+Due)")},${summary.totalCredit.toFixed(2)}`);
    lines.push(`${esc("Total Paid & Offsets (-)")},${summary.totalDebit.toFixed(2)}`);
    lines.push(`${esc("Closing Balance")},${summary.closingBalance.toFixed(2)}`);
    lines.push("");

    lines.push(
      [
        esc("Date"),
        esc("Time"),
        esc("Type"),
        esc("Particulars"),
        esc("Details"),
        esc("Billed (+Due)"),
        esc("Paid / Offset (-)"),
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
          e.type !== "opening" ? e.creditAmount.toFixed(2) : "0.00",
          e.type !== "opening" ? e.debitAmount.toFixed(2) : "0.00",
          e.runningBalance.toFixed(2),
          esc(e.notes || ""),
        ].join(",")
      );
    });

    const safeName = String(supplier?.name || "Supplier").replace(/[^a-zA-Z0-9_-]/g, "_");
    const filename = `Supplier_Statement_${safeName}_${Date.now()}.csv`;
    const targetUri = `${FileSystem.documentDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(targetUri, lines.join("\n"), {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(targetUri, {
        UTI: "public.comma-separated-values-text",
        mimeType: "text/csv",
        dialogTitle: `${supplier?.name || "Supplier"} Statement CSV`,
      });
      return true;
    }

    Alert.alert("CSV Created", `Saved to ${targetUri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting supplier CSV statement:", err);
    Alert.alert("CSV Export Failed", err?.message || "Could not create CSV file.");
    return false;
  }
}

export async function shareSupplierStatementText(
  input: SupplierStatementExportInput
): Promise<boolean> {
  try {
    const message = formatSupplierStatementText(input);
    await Share.share({
      message,
      title: `${input.supplier?.name || "Supplier"} Account Statement`,
    });
    return true;
  } catch (err: any) {
    console.error("Error sharing supplier statement text:", err);
    Alert.alert("Share Error", err?.message || "Could not share statement.");
    return false;
  }
}
