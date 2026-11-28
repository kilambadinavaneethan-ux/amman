import * as FileSystem from "expo-file-system/legacy";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Alert, Share } from "react-native";
import type {
  RawMaterialDailySummaryRow,
  RawMaterialStatementEntry,
  RawMaterialStatementSummary,
} from "../../../utils/rawMaterialStatement";

export interface RawMaterialStatementExportInput {
  material: any;
  unitSuffix: string;
  currencySymbol: string;
  periodLabel: string;
  entries: RawMaterialStatementEntry[];
  dailySummaries: RawMaterialDailySummaryRow[];
  summary: RawMaterialStatementSummary;
  company?: any;
}

function formatMoney(amount: number, currencySymbol: string): string {
  const num = Number(amount || 0);
  return `${currencySymbol}${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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
 * Formats a shareable WhatsApp / text Raw Material Account Statement.
 */
export function formatRawMaterialStatementText(input: RawMaterialStatementExportInput): string {
  const { material, unitSuffix, currencySymbol, periodLabel, entries, summary, company = {} } = input;
  const companyName = company.businessName || company.companyName || company.name || "Business Suite";

  let text = `📦 *RAW MATERIAL ACCOUNT STATEMENT*\n`;
  text += `🏢 *${companyName}*\n`;
  text += `🧱 *Material:* ${material?.itemName || "Material"} (${unitSuffix})\n`;
  text += `📅 *Period:* ${periodLabel}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📌 *Opening Stock:* ${summary.openingStock} ${unitSuffix}\n`;
  text += `🟢 *Total Stock In (+):* +${summary.totalInQty} ${unitSuffix}\n`;
  text += `🔴 *Total Stock Out (-):* -${summary.totalOutQty} ${unitSuffix}\n`;
  text += `💰 *Closing Stock:* ${summary.closingStock} ${unitSuffix}\n`;
  if (summary.totalPurchaseCost > 0) {
    text += `🧾 *Purchase Value:* ${formatMoney(summary.totalPurchaseCost, currencySymbol)}\n`;
    text += `✅ *Paid:* ${formatMoney(summary.totalAmountPaid, currencySymbol)} | ⏳ *Due:* ${formatMoney(summary.totalSupplierDue, currencySymbol)}\n`;
  }
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📋 *STATEMENT ENTRIES (${entries.length}):*\n\n`;

  entries.forEach((e, idx) => {
    const dtStr = `${formatDateDisplay(e.date)} ${formatTimeDisplay(e.date)}`.trim();
    const qtyStr =
      e.type === "opening"
        ? `${e.runningStock} ${unitSuffix}`
        : e.stockDelta >= 0
          ? `+${e.stockDelta} ${unitSuffix}`
          : `${e.stockDelta} ${unitSuffix}`;
    text += `${idx + 1}. [${dtStr}] *${e.label}*\n`;
    text += `   Qty: ${qtyStr} | Bal: *${e.runningStock} ${unitSuffix}*\n`;
    if (e.type === "purchase") {
      text += `   Rate: ${formatMoney(e.costPerUnit, currencySymbol)} | Total: ${formatMoney(e.totalCost, currencySymbol)}${e.supplierName ? ` | Supplier: ${e.supplierName}` : ""}\n`;
    }
    if (e.notes) {
      text += `   📝 ${e.notes}\n`;
    }
  });

  text += `\n_Generated via ${companyName}_`;
  return text;
}

/**
 * Generates HTML suitable for A4 PDF export or direct printing.
 */
export function generateRawMaterialStatementHtml(input: RawMaterialStatementExportInput): string {
  const { material, unitSuffix, currencySymbol, periodLabel, entries, summary, company = {} } = input;
  const companyName = company.businessName || company.companyName || company.name || "Business Suite";
  const companyPhone = company.phone || company.mobile || "";
  const companyAddress = company.address || "";
  const unitCost = Number(material?.costPrice || 0);
  const closingValuation = summary.closingStock * unitCost;

  const rowsHtml =
    entries.length > 0
      ? entries
          .map((e, idx) => {
            const isIn = e.stockDelta > 0;
            const isOut = e.stockDelta < 0;
            const qtyColor = e.type === "opening" ? "#475569" : isIn ? "#059669" : "#DC2626";
            const particularsParts = [escapeHtml(e.label)];
            if (e.supplierName) particularsParts.push(`Supplier: ${escapeHtml(e.supplierName)}`);
            if (e.notes) particularsParts.push(escapeHtml(e.notes));

            return `
              <tr>
                <td style="text-align:center; color:#64748B;">${idx + 1}</td>
                <td>
                  <div style="font-weight:600; color:#0F172A;">${formatDateDisplay(e.date)}</div>
                  <div style="font-size:10px; color:#64748B;">${formatTimeDisplay(e.date)}</div>
                </td>
                <td>
                  <div style="font-weight:700; color:#0F172A;">${particularsParts[0]}</div>
                  ${particularsParts.slice(1).map((p) => `<div style="font-size:10px; color:#475569;">${p}</div>`).join("")}
                </td>
                <td style="text-align:right; font-weight:700; color:${e.inQty > 0 && e.type !== "opening" ? "#059669" : "#94A3B8"};">
                  ${e.type !== "opening" && e.inQty > 0 ? `+${e.inQty}` : "-"}
                </td>
                <td style="text-align:right; font-weight:700; color:${isOut ? "#DC2626" : "#94A3B8"};">
                  ${e.outQty > 0 ? `-${e.outQty}` : "-"}
                </td>
                <td style="text-align:right; color:#334155;">
                  ${e.type === "purchase" ? formatMoney(e.costPerUnit, currencySymbol) : "-"}
                </td>
                <td style="text-align:right; font-weight:600; color:#0F172A;">
                  ${e.type === "purchase" ? formatMoney(e.totalCost, currencySymbol) : "-"}
                </td>
                <td style="text-align:right; font-weight:800; color:${qtyColor === "#DC2626" ? "#0F172A" : "#1E3A8A"};">
                  ${e.runningStock} ${escapeHtml(unitSuffix)}
                </td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="8" style="text-align:center; padding:18px; color:#64748B;">No statement entries found for this period.</td></tr>`;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Raw Material Account Statement - ${escapeHtml(material?.itemName || "Material")}</title>
  <style>
    @page { margin: 14mm; size: A4 portrait; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    body { color: #0F172A; font-size: 11.5px; line-height: 1.45; padding: 16px; background: #FFFFFF; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 2px solid #E2E8F0; margin-bottom: 16px; }
    .company { font-size: 20px; font-weight: 800; color: #1E3A8A; }
    .sub { font-size: 11px; color: #64748B; margin-top: 2px; }
    .badge { background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 8px; padding: 8px 12px; text-align: right; }
    .badge-title { font-size: 14px; font-weight: 800; color: #1D4ED8; text-transform: uppercase; }
    .material-box { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px; background: #F8FAFC; }
    .kpi-label { font-size: 9.5px; font-weight: 700; color: #64748B; text-transform: uppercase; }
    .kpi-val { font-size: 15px; font-weight: 800; margin-top: 3px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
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
      <div class="badge-title">Raw Material Statement</div>
      <div class="sub">Period: ${escapeHtml(periodLabel)}</div>
      <div class="sub">Generated: ${formatDateDisplay(new Date())}</div>
    </div>
  </div>

  <div class="material-box">
    <div>
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Raw Material Profile</div>
      <div style="font-size:15px; font-weight:800; color:#0F172A;">${escapeHtml(material?.itemName || "Material")}</div>
      <div style="font-size:11px; color:#475569;">Unit: ${escapeHtml(unitSuffix)} • Unit Cost: ${formatMoney(unitCost, currencySymbol)}</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:10px; font-weight:700; color:#64748B; text-transform:uppercase;">Closing Valuation</div>
      <div style="font-size:15px; font-weight:800; color:#1E3A8A;">${formatMoney(closingValuation, currencySymbol)}</div>
      <div style="font-size:11px; color:#475569;">Purchases: ${formatMoney(summary.totalPurchaseCost, currencySymbol)} (Due: ${formatMoney(summary.totalSupplierDue, currencySymbol)})</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Opening Stock</div>
      <div class="kpi-val">${summary.openingStock} ${escapeHtml(unitSuffix)}</div>
    </div>
    <div class="kpi" style="background:#ECFDF5; border-color:#A7F3D0;">
      <div class="kpi-label" style="color:#047857;">Total Stock In (+)</div>
      <div class="kpi-val" style="color:#059669;">+${summary.totalInQty} ${escapeHtml(unitSuffix)}</div>
    </div>
    <div class="kpi" style="background:#FEF2F2; border-color:#FECACA;">
      <div class="kpi-label" style="color:#B91C1C;">Total Stock Out (-)</div>
      <div class="kpi-val" style="color:#DC2626;">-${summary.totalOutQty} ${escapeHtml(unitSuffix)}</div>
    </div>
    <div class="kpi" style="background:#EFF6FF; border-color:#BFDBFE;">
      <div class="kpi-label" style="color:#1D4ED8;">Closing Stock</div>
      <div class="kpi-val" style="color:#1E3A8A;">${summary.closingStock} ${escapeHtml(unitSuffix)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:28px; text-align:center;">#</th>
        <th style="width:88px;">Date</th>
        <th>Particulars / Supplier / Notes</th>
        <th style="width:62px; text-align:right;">In (+)</th>
        <th style="width:62px; text-align:right;">Out (-)</th>
        <th style="width:70px; text-align:right;">Rate</th>
        <th style="width:82px; text-align:right;">Amount</th>
        <th style="width:82px; text-align:right;">Balance</th>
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

export async function exportRawMaterialStatementPdf(input: RawMaterialStatementExportInput): Promise<boolean> {
  try {
    const html = generateRawMaterialStatementHtml(input);
    const printResult = await Print.printToFileAsync({ html, base64: true });

    if (await Sharing.isAvailableAsync()) {
      const safeName = String(input.material?.itemName || "Material").replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `Statement_${safeName}_${Date.now()}.pdf`;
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
        dialogTitle: `${input.material?.itemName || "Raw Material"} Account Statement`,
      });
      return true;
    }

    Alert.alert("Sharing Unavailable", `PDF generated at: ${printResult.uri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting raw material PDF statement:", err);
    Alert.alert("PDF Export Failed", err?.message || "Could not generate PDF statement.");
    return false;
  }
}

export async function printRawMaterialStatement(input: RawMaterialStatementExportInput): Promise<boolean> {
  try {
    const html = generateRawMaterialStatementHtml(input);
    await Print.printAsync({ html });
    return true;
  } catch (err: any) {
    console.error("Error printing raw material statement:", err);
    Alert.alert("Print Error", err?.message || "Could not print statement.");
    return false;
  }
}

export async function exportRawMaterialStatementCsv(input: RawMaterialStatementExportInput): Promise<boolean> {
  try {
    const { material, unitSuffix, periodLabel, entries, summary } = input;
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const lines: string[] = [];
    lines.push(`${esc("RAW MATERIAL ACCOUNT STATEMENT")},${esc(material?.itemName || "")}`);
    lines.push(`${esc("Unit")},${esc(unitSuffix)}`);
    lines.push(`${esc("Period")},${esc(periodLabel)}`);
    lines.push(`${esc("Opening Stock")},${summary.openingStock}`);
    lines.push(`${esc("Total Stock In (+)")},${summary.totalInQty}`);
    lines.push(`${esc("Total Stock Out (-)")},${summary.totalOutQty}`);
    lines.push(`${esc("Closing Stock")},${summary.closingStock}`);
    lines.push(`${esc("Total Purchase Cost")},${summary.totalPurchaseCost.toFixed(2)}`);
    lines.push(`${esc("Total Paid")},${summary.totalAmountPaid.toFixed(2)}`);
    lines.push(`${esc("Supplier Due")},${summary.totalSupplierDue.toFixed(2)}`);
    lines.push("");

    lines.push(
      [
        esc("Date"),
        esc("Time"),
        esc("Type"),
        esc("Particulars"),
        esc("Supplier"),
        esc(`In (${unitSuffix})`),
        esc(`Out (${unitSuffix})`),
        esc("Unit Rate"),
        esc("Total Cost"),
        esc("Amount Paid"),
        esc("Due"),
        esc(`Running Stock (${unitSuffix})`),
        esc("Notes"),
      ].join(",")
    );

    entries.forEach((e) => {
      lines.push(
        [
          esc(formatDateDisplay(e.date)),
          esc(formatTimeDisplay(e.date)),
          esc(e.type.toUpperCase()),
          esc(e.label),
          esc(e.supplierName || ""),
          e.type !== "opening" ? e.inQty : 0,
          e.outQty,
          e.type === "purchase" ? e.costPerUnit.toFixed(2) : "",
          e.type === "purchase" ? e.totalCost.toFixed(2) : "",
          e.type === "purchase" ? e.amountPaid.toFixed(2) : "",
          e.type === "purchase" ? e.remainingBalance.toFixed(2) : "",
          e.runningStock,
          esc(e.notes || ""),
        ].join(",")
      );
    });

    const safeName = String(material?.itemName || "Material").replace(/[^a-zA-Z0-9_-]/g, "_");
    const filename = `Statement_${safeName}_${Date.now()}.csv`;
    const targetUri = `${FileSystem.documentDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(targetUri, lines.join("\n"), {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(targetUri, {
        UTI: "public.comma-separated-values-text",
        mimeType: "text/csv",
        dialogTitle: `${material?.itemName || "Raw Material"} Statement CSV`,
      });
      return true;
    }

    Alert.alert("CSV Created", `Saved to ${targetUri}`);
    return true;
  } catch (err: any) {
    console.error("Error exporting raw material CSV statement:", err);
    Alert.alert("CSV Export Failed", err?.message || "Could not create CSV file.");
    return false;
  }
}

export async function shareRawMaterialStatementText(input: RawMaterialStatementExportInput): Promise<boolean> {
  try {
    const message = formatRawMaterialStatementText(input);
    await Share.share({
      message,
      title: `${input.material?.itemName || "Raw Material"} Account Statement`,
    });
    return true;
  } catch (err: any) {
    console.error("Error sharing raw material statement text:", err);
    Alert.alert("Share Error", err?.message || "Could not share statement.");
    return false;
  }
}
