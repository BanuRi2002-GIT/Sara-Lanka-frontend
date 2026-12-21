import { SHOP_NAME, SHOP_PHONE, BILL_BADGE, BILL_ADDRESS_LINE, BILL_PHONES, BILL_FOOTER_LINES } from '../config/shop';
import { tr } from '../i18n';
// src/components/BillTemplates.jsx

export const ThermalBillHTML = ({ salesData, billNo, customerName, mobile, globalLoanAmount = 0, billSize = '3inch' }) => {
    const formatNumber = (num) => {
        if (typeof num !== 'number' && typeof num !== 'string') return '0';
        const number = parseFloat(num);
        if (isNaN(number)) return '0';

        if (Number.isInteger(number)) {
            return number.toLocaleString('en-US');
        } else {
            const parts = number.toFixed(2).split('.');
            const wholePart = parseInt(parts[0]).toLocaleString('en-US');
            return `${wholePart}.${parts[1]}`;
        }
    };

    // Same format as the shop's old bill: 12/17/2026 and 11:50:39 AM
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()}`;
    const time = `${pad(now.getHours() % 12 || 12)}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ${now.getHours() < 12 ? 'AM' : 'PM'}`;
    const money = (n) => (parseFloat(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const groupedById = new Map();
    salesData.forEach((s, index) => {
        const id = s.id ?? `__row_${index}`;
        if (!groupedById.has(id)) {
            groupedById.set(id, {
                ...s,
                weight: parseFloat(s.weight) || 0,
                price_per_kg: parseFloat(s.price_per_kg) || 0,
                packs: parseInt(s.packs) || 0,
                CustomerPackCost: parseFloat(s.CustomerPackCost) || 0
            });
        } else {
            const existing = groupedById.get(id);
            existing.weight += parseFloat(s.weight) || 0;
            existing.packs += parseInt(s.packs) || 0;
        }
    });

    const uniqueSalesData = Array.from(groupedById.values());

    let totalSales = 0;
    let totalPackCost = 0;
    const consolidatedSummary = {};

    uniqueSalesData.forEach(s => {
        const itemName = s.item_name || 'Unknown';
        const weight = s.weight;
        const price = s.price_per_kg;
        const packs = s.packs;
        const packCost = s.CustomerPackCost;

        if (!consolidatedSummary[itemName]) consolidatedSummary[itemName] = { totalWeight: 0, totalPacks: 0 };
        consolidatedSummary[itemName].totalWeight += weight;
        consolidatedSummary[itemName].totalPacks += packs;

        totalSales += (weight * price);
        totalPackCost += (packs * packCost);
    });

    const totalPacksSum = Object.values(consolidatedSummary).reduce((sum, item) => sum + item.totalPacks, 0);
    const finalGrandTotal = totalSales + totalPackCost;

    // Optimized for Epson TM-T81III (80mm width)
    const receiptMaxWidth = '280px'; // Slightly narrower than 350px to ensure no cutoff

    // Each line: item name | owner (supplier code), then packs  weight  price  value
    const itemsHtml = uniqueSalesData.map(s => `
        <tr><td colspan="2" style="padding-top:4px;">${s.item_name || ""}</td><td colspan="2" style="text-align:right; padding-top:4px;">${(s.supplier_code || "").toUpperCase()}</td></tr>
        <tr>
            <td style="text-align:center;">${formatNumber(s.packs)}</td>
            <td style="text-align:right;">${money(s.weight)}</td>
            <td style="text-align:right;">${money(s.price_per_kg)}</td>
            <td style="text-align:right;">${money(s.weight * s.price_per_kg)}</td>
        </tr>`).join("");

    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body { font-family: 'Iskoola Pota', 'Arial', sans-serif; background: white; color: #000; }
            .receipt-main { width: ${receiptMaxWidth}; margin: 0 auto; padding: 6px; }
            @media print {
                @page { margin: 0; size: 80mm auto; }
                body { width: 80mm; }
            }
            hr { border: none; border-top: 1px solid #000; margin: 6px 0; }
            table { width: 100%; border-collapse: collapse; font-size: 14px; }
            td, th { padding: 1px 0; font-weight: normal; }
        </style>
    </head>
    <body>
        <div class="receipt-main">
            <div style="display:flex; align-items:center; gap:10px;">
                <span style="border:2px solid #000; padding:1px 6px; font-size:20px; font-weight:bold;">${BILL_BADGE}</span>
                <span style="flex:1; text-align:center; font-size:26px; font-weight:bold; white-space:nowrap;">${SHOP_NAME}</span>
            </div>
            <div style="font-size:10px; font-weight:bold; margin-top:2px; white-space:nowrap;">${tr(BILL_ADDRESS_LINE)}</div>

            <div style="display:flex; justify-content:space-between; font-size:13px; margin-top:8px;">
                <span>${tr("වේලාව")} : ${time}</span>
                <span>${tr("දිනය")} : ${date}</span>
            </div>
            <div style="font-size:12px;">${tr("දු.ඇ")} :${BILL_PHONES}</div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px;">
                <span style="font-size:13px;">${tr("බිල් අංකය")} : ${billNo}</span>
                <span style="border:1px solid #000; min-width:48%; padding:4px 8px; text-align:center; font-size:26px; font-weight:bold;">${(customerName || "").toUpperCase()}</span>
            </div>

            <hr style="margin-top:8px;" />
            <table>
                <colgroup><col style="width:16%;"><col style="width:24%;"><col style="width:26%;"><col style="width:34%;"></colgroup>
                <thead>
                    <tr><th colspan="2" style="text-align:left;">${tr("වර්ගය")}</th><th colspan="2" style="text-align:right;">${tr("අයිතිය")}</th></tr>
                    <tr>
                        <th style="text-align:left;">${tr("මලු")}</th>
                        <th style="text-align:left;">${tr("බර")}</th>
                        <th style="text-align:center;">${tr("මිල")}</th>
                        <th style="text-align:center;">${tr("එකතුව")}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr><td colspan="4"><hr /></td></tr>
                    ${itemsHtml}
                </tbody>
                <tfoot>
                    <tr style="border-top:1px solid #000;">
                        <td style="text-align:center; padding-top:2px;">${formatNumber(totalPacksSum)}</td>
                        <td colspan="3" style="text-align:right; padding-top:2px;">${Number(totalSales).toFixed(2)}</td>
                    </tr>
                    ${totalPackCost > 0 ? `
                    <tr>
                        <td colspan="2" style="font-weight:bold;">${tr("මලු")}</td>
                        <td colspan="2" style="text-align:right;">${money(totalPackCost)}</td>
                    </tr>` : ''}
                </tfoot>
            </table>

            <hr />
            <div style="display:flex; justify-content:space-between; align-items:center; padding:0 4px;">
                <span style="font-size:15px;">${tr("එකතුව")}</span>
                <span style="font-size:28px; font-weight:bold;">${money(finalGrandTotal)}</span>
            </div>
            <div style="border-top:1px solid #000; border-bottom:1px solid #000; height:4px; margin-top:4px;"></div>
            ${globalLoanAmount !== 0 ? `
            <div style="display:flex; justify-content:space-between; font-size:15px; margin-top:8px;">
                <span>${tr("පෙර ණය:")}</span>
                <span>Rs. ${money(Math.abs(globalLoanAmount))}</span>
            </div>` : ''}

            <div style="margin-top:50px; text-align:center; font-size:11px; font-weight:bold; line-height:1.5;">
                ${BILL_FOOTER_LINES.map(line => `<div>${tr(line)}</div>`).join('')}
            </div>
        </div>
    </body>
    </html>`;
};

// src/components/BillTemplates.jsx

export const A4BillHTML = ({ salesData, billNo, customerName, mobile, globalLoanAmount = 0, billWidth = '98mm', topMargin = '10mm' }) => {
    const formatNumber = (num) => {
        if (typeof num !== 'number' && typeof num !== 'string') return '0.00';
        const number = parseFloat(num);
        if (isNaN(number)) return '0.00';
        return number.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    };

    const date = new Date().toLocaleDateString('si-LK');
    const time = new Date().toLocaleTimeString('si-LK', { hour: '2-digit', minute: '2-digit', hour12: false });

    const groupedById = new Map();
    salesData.forEach((s, index) => {
        const id = s.id ?? `__row_${index}`;
        if (!groupedById.has(id)) {
            groupedById.set(id, {
                ...s,
                weight: parseFloat(s.weight) || 0,
                price_per_kg: parseFloat(s.price_per_kg) || 0,
                packs: parseInt(s.packs) || 0,
                CustomerPackCost: parseFloat(s.CustomerPackCost) || 0
            });
        } else {
            const existing = groupedById.get(id);
            existing.weight += parseFloat(s.weight) || 0;
            existing.packs += parseInt(s.packs) || 0;
        }
    });

    const uniqueSalesData = Array.from(groupedById.values());

    let totalSales = 0;
    let totalPacks = 0;
    let totalPackCost = 0;
    const itemsList = [];

    uniqueSalesData.forEach((s, index) => {
        const weight = s.weight;
        const price = s.price_per_kg;
        const packs = s.packs;
        const packCost = s.CustomerPackCost;
        const itemTotal = weight * price;

        totalSales += itemTotal;
        totalPacks += packs;
        totalPackCost += packs * packCost;

        itemsList.push({
            id: index + 1,
            name: s.item_name || 'Unknown',
            code: s.item_code || '',
            weight: weight,
            price: price,
            packs: packs,
            total: itemTotal
        });
    });

    const finalGrandTotal = totalSales + totalPackCost + globalLoanAmount;

    // ALL SIZES ARE NOW AT 65% OF ORIGINAL (multiplied by 0.65)
    const getStyles = (width) => {
        const widthNum = parseInt(width);

        let headerFontSize, shopFontSize, normalFontSize, smallFontSize, tinyFontSize;
        let tableHeaderFontSize, tableDataFontSize, totalRowFontSize, netTotalFontSize;

        if (widthNum <= 58) {
            headerFontSize = '2.9mm';    // 4.5mm × 0.65
            shopFontSize = '2.3mm';      // 3.5mm × 0.65
            normalFontSize = '2.3mm';    // 3.5mm × 0.65
            smallFontSize = '2.1mm';     // 3.2mm × 0.65
            tinyFontSize = '2mm';        // 3mm × 0.65
            tableHeaderFontSize = '2.1mm'; // 3.2mm × 0.65
            tableDataFontSize = '3.3mm';   // 5mm × 0.65
            totalRowFontSize = '2.5mm';    // 3.8mm × 0.65
            netTotalFontSize = '2.9mm';    // 4.5mm × 0.65
        } else if (widthNum <= 80) {
            headerFontSize = '3.6mm';    // 5.5mm × 0.65
            shopFontSize = '2.6mm';      // 4mm × 0.65
            normalFontSize = '2.6mm';    // 4mm × 0.65
            smallFontSize = '2.4mm';     // 3.7mm × 0.65
            tinyFontSize = '2.3mm';      // 3.5mm × 0.65
            tableHeaderFontSize = '2.4mm'; // 3.7mm × 0.65
            tableDataFontSize = '3.4mm';   // 5.3mm × 0.65
            totalRowFontSize = '2.7mm';    // 4.2mm × 0.65
            netTotalFontSize = '3.3mm';    // 5mm × 0.65
        } else {
            headerFontSize = '4.6mm';    // 7mm × 0.65
            shopFontSize = '2.9mm';      // 4.5mm × 0.65
            normalFontSize = '2.7mm';    // 4.2mm × 0.65
            smallFontSize = '2.6mm';     // 4mm × 0.65
            tinyFontSize = '2.4mm';      // 3.7mm × 0.65
            tableHeaderFontSize = '2.6mm'; // 4mm × 0.65
            tableDataFontSize = '3.6mm';   // 5.5mm × 0.65
            totalRowFontSize = '2.9mm';    // 4.5mm × 0.65
            netTotalFontSize = '3.6mm';    // 5.5mm × 0.65
        }

        return {
            containerWidth: width,
            headerFontSize,
            shopFontSize,
            normalFontSize,
            smallFontSize,
            tinyFontSize,
            tableHeaderFontSize,
            tableDataFontSize,
            totalRowFontSize,
            netTotalFontSize,
            padding: widthNum <= 58 ? '2mm' : '2.6mm',      // 3mm/4mm × 0.65
            cellPadding: widthNum <= 58 ? '1mm' : '1.3mm'  // 1.5mm/2mm × 0.65
        };
    };

    const styles = getStyles(billWidth);

    const ITEMS_PER_PAGE = 9;

    const splitItemsIntoPages = (items, itemsPerPage = 9) => {
        const pages = [];
        for (let i = 0; i < items.length; i += itemsPerPage) {
            pages.push(items.slice(i, i + itemsPerPage));
        }
        return pages;
    };

    const itemPages = splitItemsIntoPages(itemsList, ITEMS_PER_PAGE);

    const generatePage = (pageItems, pageNumber, isLastPage) => {
        const pageItemsRows = pageItems.map((item) => {
            return `
            <tr style="page-break-inside: avoid;">
                <td style="text-align: center; padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${item.id}</td>
                <td style="padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${item.name}<br><span style="font-size: ${parseFloat(styles.tableDataFontSize) * 0.9}mm;">${item.code}</span></td>
                <td class="text-right" style="padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${formatNumber(item.weight)}</td>
                <td class="text-right" style="padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${formatNumber(item.price)}</td>
                <td class="text-center" style="padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${item.packs}</td>
                <td class="text-right" style="padding: ${styles.cellPadding}; font-size: ${styles.tableDataFontSize};">${formatNumber(item.total)}</td>
            </tr>
        `;
        }).join('');

        let pageTotalSales = 0;
        let pageTotalPacks = 0;
        pageItems.forEach(item => {
            pageTotalSales += item.total;
            pageTotalPacks += item.packs;
        });

        return `
        <div class="receipt-container" style="page-break-after: ${isLastPage ? 'avoid' : 'always'};">
            ${pageNumber === 1 ? `
            <div class="header">
                <div class="shop-name">${SHOP_NAME}</div>
                <div class="shop-address">${tr("දඹුල්ල විශේෂ ආර්ථික මධ්‍යස්ථානය")}</div>
                <div class="shop-phone">${tr("දුරකථන:")} ${SHOP_PHONE}</div>
            </div>
            
            <div class="info-row" style="display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 4.6mm; font-weight: bold;">F2-1</div>
                <div style="font-size: 4.6mm; font-weight: bold;">${tr("ගණුම්කරු:")} ${(customerName || '').toUpperCase()}</div>
            </div>
            
            <div class="info-row">
                <div style="font-size: 3.6mm;">${tr("අංකය:")} ${billNo}</div>
                <div style="font-size: 3.6mm;">${tr("දිනය:")} ${date}</div>
            </div>
            ` : `
            <div class="header-continued">
                <div class="continued-label">${tr("(පිටුව")} ${pageNumber} / ${itemPages.length} ${tr("- කරුණාකර දිගටම කියවන්න)")}</div>
            </div>
            `}

            ${itemPages.length > 1 ? `
            <div style="margin-bottom: 1.3mm; font-size: ${styles.tinyFontSize}; text-align: center; font-weight: bold;">
                ${tr("පිටුව")} ${pageNumber} / ${itemPages.length}
            </div>
            ` : ''}

            <table>
                <colgroup>
                    <col style="width: 8%">
                    <col style="width: 32%">
                    <col style="width: 15%">
                    <col style="width: 15%">
                    <col style="width: 10%">
                    <col style="width: 20%">
                </colgroup>
                <thead>
                    <tr>
                        <th style="font-size: ${styles.tableHeaderFontSize};">#</th>
                        <th style="font-size: ${styles.tableHeaderFontSize};">${tr("අයිතමය")}</th>
                        <th style="font-size: ${styles.tableHeaderFontSize};">${tr("බර(kg)")}</th>
                        <th style="font-size: ${styles.tableHeaderFontSize};">${tr("මිල")}</th>
                        <th style="font-size: ${styles.tableHeaderFontSize};">${tr("මලු")}</th>
                        <th style="font-size: ${styles.tableHeaderFontSize};">${tr("එකතුව")}</th>
                    </tr>
                </thead>
                <tbody>
                    ${pageItemsRows || ''}
                </tbody>
                <tfoot>
                    <tr style="background: #f0f0f0;">
                        <td colspan="2" style="font-size: ${styles.smallFontSize}; font-weight: bold; padding: ${styles.cellPadding};">${tr("මෙම පිටුවේ එකතුව")}</td>
                        <td class="text-right" style="font-size: ${styles.smallFontSize}; font-weight: bold; padding: ${styles.cellPadding};">${formatNumber(pageTotalSales)}</td>
                        <td style="font-size: ${styles.smallFontSize}; font-weight: bold; padding: ${styles.cellPadding};"></td>
                        <td class="text-center" style="font-size: ${styles.smallFontSize}; font-weight: bold; padding: ${styles.cellPadding};">${pageTotalPacks}</td>
                        <td style="font-size: ${styles.smallFontSize}; font-weight: bold; padding: ${styles.cellPadding};"></td>
                    </tr>
                </tfoot>
            </table>

            ${isLastPage ? `
            <div class="totals-section">
                <div class="total-row"><span>${tr("භාණ්ඩ එකතුව:")}</span><span>${tr("රු.")} ${formatNumber(totalSales)}</span></div>
                <div class="total-row"><span>${tr("මලු වියදම:")}</span><span>${tr("රු.")} ${formatNumber(totalPackCost)}</span></div>
                ${globalLoanAmount !== 0 ? `<div class="total-row"><span>${tr("පෙර ණය:")}</span><span>${tr("රු.")} ${formatNumber(Math.abs(globalLoanAmount))}</span></div>` : ''}
                <div class="net-total">
                    <span>${tr("මුළු ගෙවිය යුතු මුදල:")}</span>
                    <span>${tr("රු.")} ${formatNumber(finalGrandTotal)}</span>
                </div>
            </div>
            
            <div class="footer">
                ${tr("*** ස්තුතියි! නැවත පැමිණෙන්න ***")}
                <div style="margin-top: 1mm; font-size: ${styles.tinyFontSize};">${date} | ${time}</div>
            </div>
            ` : `
            <div class="footer" style="margin-top: 2.6mm; text-align: center; font-size: ${styles.smallFontSize}; border-top: 0.3mm dashed #000; padding-top: 1.6mm;">
                ${tr("*** කරුණාකර පහත පිටුවට හැරෙන්න ***")}
            </div>
            `}
        </div>
    `;
    };

    let allPagesHTML = '';
    if (itemsList.length === 0) {
        allPagesHTML = `
            <div class="receipt-container">
                <div class="header">
                    <div class="shop-name">${SHOP_NAME}</div>
                    <div class="shop-address">${tr("දඹුල්ල විශේෂ ආර්ථික මධ්‍යස්ථානය")}</div>
                    <div class="shop-phone">${tr("දුරකථන:")} ${SHOP_PHONE}</div>
                </div>
                
                <div class="info-row" style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="font-size: 4.6mm; font-weight: bold;">F2-1</div>
                    <div style="font-size: 4.6mm; font-weight: bold;">${tr("ගණුම්කරු:")} ${(customerName || '').toUpperCase()}</div>
                </div>
                
                <div class="info-row">
                    <div style="font-size: 3.6mm;">${tr("අංකය:")} ${billNo}</div>
                    <div style="font-size: 3.6mm;">${tr("දිනය:")} ${date}</div>
                </div>
                
                <div style="text-align: center; padding: 6.5mm; font-size: ${styles.normalFontSize}; font-weight: bold;">
                    ${tr("අයිතම නොමැත")}
                </div>
                
                <div class="footer">
                    ${tr("*** ස්තුතියි! නැවත පැමිණෙන්න ***")}
                    <div style="margin-top: 1mm; font-size: ${styles.tinyFontSize};">${date} | ${time}</div>
                </div>
            </div>
        `;
    } else {
        itemPages.forEach((page, idx) => {
            allPagesHTML += generatePage(page, idx + 1, idx === itemPages.length - 1);
        });
    }

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        * { 
            margin: 0; 
            padding: 0; 
            box-sizing: border-box; 
            -webkit-print-color-adjust: exact; 
            print-color-adjust: exact;
        }
        
        body { 
            font-family: 'Iskoola Pota', Arial, sans-serif; 
            background: #f0f0f0; 
            padding: 0;
            margin: 0;
        }

        .receipt-container { 
            width: ${styles.containerWidth}; 
            max-width: ${styles.containerWidth};
            min-width: ${styles.containerWidth};
            background: white;
            padding: ${styles.padding};
            margin: ${topMargin} auto 0 auto;
            box-shadow: 0 0 10px rgba(0,0,0,0.1);
            page-break-after: always;
            page-break-inside: avoid;
        }

        @media print {
            body { 
                background: white; 
                padding: 0; 
                margin: 0;
            }
            .receipt-container { 
                box-shadow: none; 
                margin: 0 auto !important;
                page-break-after: always;
                page-break-inside: avoid;
            }
            @page { 
                size: ${styles.containerWidth} auto;
                margin: 0mm;
            }
        }

        div, span, p, td, th, strong, .shop-name, .shop-address, .shop-phone, 
        .info-row, .total-row, .net-total, .footer, .header-continued { 
            color: #000 !important; 
            font-weight: bold !important; 
        }

        .header { 
            text-align: center; 
            border-bottom: 0.5mm solid #000; 
            padding-bottom: 1.6mm; 
            margin-bottom: 1.6mm; 
        }
        
        .header-continued {
            text-align: center;
            border-bottom: 0.3mm solid #000;
            padding-bottom: 1.3mm;
            margin-bottom: 1.6mm;
        }
        
        .continued-label {
            font-size: ${styles.smallFontSize};
            font-weight: bold;
            color: #333;
        }
        
        .shop-name { 
            font-size: ${styles.headerFontSize}; 
            margin-bottom: 1mm; 
            font-weight: bold;
        }
        .shop-address, .shop-phone { 
            font-size: ${styles.shopFontSize}; 
            margin: 0.7mm 0; 
            font-weight: bold;
        }

        .info-row { 
            display: flex; 
            justify-content: space-between; 
            margin-bottom: 1.6mm; 
            padding: 1.3mm; 
            border: 0.3mm solid #000; 
            font-size: ${styles.normalFontSize};
            font-weight: bold;
        }

        table { 
            width: 100%; 
            border-collapse: collapse; 
            margin-bottom: 1.6mm;
            table-layout: fixed;
        }
        
        th { 
            border: 0.3mm solid #000; 
            padding: ${styles.cellPadding}; 
            background: #eee; 
            font-weight: bold;
        }
        
        td { 
            border: 0.2mm solid #000; 
            vertical-align: top;
            font-weight: bold;
        }

        .text-right { text-align: right; }
        .text-center { text-align: center; }

        .totals-section { 
            margin-top: 1.6mm; 
            border-top: 0.3mm solid #000; 
            padding-top: 1.6mm;
        }
        
        .total-row { 
            display: flex; 
            justify-content: space-between; 
            padding: 1mm 0; 
            font-size: ${styles.totalRowFontSize};
            font-weight: bold;
        }
        
        .net-total { 
            display: flex; 
            justify-content: space-between; 
            padding: 1.6mm 1mm; 
            border-top: 0.5mm solid #000; 
            border-bottom: 0.5mm solid #000;
            font-size: ${styles.netTotalFontSize};
            margin-top: 1.3mm; 
            background: #f9f9f9;
            font-weight: bold;
        }

        .footer { 
            margin-top: 2.6mm; 
            text-align: center; 
            font-size: ${styles.smallFontSize}; 
            border-top: 0.3mm dashed #000; 
            padding-top: 1.6mm; 
            font-weight: bold;
        }
    </style>
</head>
<body>
    ${allPagesHTML}
</body>
</html>`;
};