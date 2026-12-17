import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const inrAmountFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const formatInr = (amount) => `₹${inrAmountFormatter.format(Number(amount) || 0)}`;

const joinAddress = (parts) => parts.filter(Boolean).join(', ');

const formatInvoiceDate = (value) => {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
};

const numberToIndianWords = (value) => {
  const number = Math.floor(value);
  const smallNumbers = [
    'ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
    'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN',
    'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'
  ];
  const tens = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

  if (number < 20) return smallNumbers[number];
  if (number < 100) {
    return `${tens[Math.floor(number / 10)]}${number % 10 ? ` ${smallNumbers[number % 10]}` : ''}`;
  }
  if (number < 1000) {
    return `${smallNumbers[Math.floor(number / 100)]} HUNDRED${number % 100 ? ` AND ${numberToIndianWords(number % 100)}` : ''}`;
  }
  for (const [unit, label] of [[10000000, 'CRORE'], [100000, 'LAKH'], [1000, 'THOUSAND']]) {
    if (number >= unit) {
      const quotient = Math.floor(number / unit);
      const remainder = number % unit;
      return `${numberToIndianWords(quotient)} ${label}${remainder ? ` ${numberToIndianWords(remainder)}` : ''}`;
    }
  }
  return '';
};

const amountInIndianWords = (amountInPaise) => {
  const rupees = Math.floor(amountInPaise / 100);
  const paise = amountInPaise % 100;
  const amount = `${numberToIndianWords(rupees)} RUPEES`;
  return `${amount}${paise ? ` AND ${numberToIndianWords(paise)} PAISE` : ''} ONLY.`;
};

const configurePdfFont = (doc, fontBase64) => {
  doc.addFileToVFS('NotoSans.ttf', fontBase64);
  doc.addFont('NotoSans.ttf', 'NotoSans', 'normal');
  doc.addFont('NotoSans.ttf', 'NotoSans', 'bold');
  doc.setFont('NotoSans', 'normal');
};

const getDuration = (plan, subscription) => plan.duration_value && plan.duration_unit
  ? `${plan.duration_value} ${plan.duration_unit}`
  : `${plan.duration_days || subscription.duration_days || '—'} days`;

export const generateInvoicePdf = (data, fontBase64) => {
  const {
    invoiceNumber, invoiceDate, amounts, companyAddress, customerAddress,
    profile, subscription, plan, companySettings
  } = data;
  const doc = new jsPDF({ format: 'a4', unit: 'mm' });
  configurePdfFont(doc, fontBase64);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const companyNameLines = doc.splitTextToSize(companySettings.company_name || 'Company name not configured', 100);
  const addressLines = doc.splitTextToSize(companyAddress || 'Company address not configured', 102);
  const headerHeight = Math.max(
    40,
    18 + companyNameLines.length * 5 + addressLines.length * 4
      + 4 + (companySettings.company_gst_number ? 4 : 0)
  );
  const headerY = 12;

  doc.setFillColor(8, 26, 56);
  doc.roundedRect(margin, headerY, contentWidth, headerHeight, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(14);
  doc.text(companyNameLines, margin + 6, headerY + 10);
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8.5);
  let sellerDetailsY = headerY + 10 + companyNameLines.length * 5;
  doc.text(addressLines, margin + 6, sellerDetailsY);
  sellerDetailsY += addressLines.length * 4;
  doc.text(`Phone: ${companySettings.company_phone || 'Not configured'}`, margin + 6, sellerDetailsY);
  if (companySettings.company_gst_number) {
    doc.text(`GSTIN: ${companySettings.company_gst_number}`, margin + 6, sellerDetailsY + 4);
  }
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(13);
  doc.text('TAX INVOICE', pageWidth - margin - 6, headerY + 11, { align: 'right' });

  const customerDetails = [
    profile.full_name || 'Registered User',
    profile.company_name,
    customerAddress || 'Address not provided',
    `Phone: ${profile.phone_number || 'Not provided'}`,
    profile.email ? `Email: ${profile.email}` : '',
    profile.gst_number ? `GST Number: ${profile.gst_number}` : ''
  ].filter(Boolean).join('\n');

  autoTable(doc, {
    startY: headerY + headerHeight + 8,
    head: [['CUSTOMER DETAIL', 'INVOICE DETAIL']],
    body: [[
      customerDetails || 'Registered customer',
      `Invoice No: ${invoiceNumber}\nInvoice Date: ${formatInvoiceDate(invoiceDate)}`
    ]],
    theme: 'grid',
    margin: { left: margin, right: margin },
    styles: { font: 'NotoSans', fontSize: 8, cellPadding: 3, overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [11, 77, 162], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 112 }, 1: { cellWidth: 'auto' } }
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 8,
    head: [['SR. NO.', 'NAME OF SERVICE', 'TAXABLE VALUE', 'IGST (18%)', 'TOTAL']],
    body: [[
      '1',
      `${plan.name}\nSubscription plan · ${getDuration(plan, subscription)}`,
      formatInr(amounts.planPricePaise / 100),
      formatInr(amounts.igstPaise / 100),
      formatInr(amounts.grandTotalPaise / 100)
    ]],
    foot: [[
      { content: 'Grand Total', colSpan: 4, styles: { halign: 'right' } },
      formatInr(amounts.grandTotalPaise / 100)
    ]],
    theme: 'grid',
    margin: { left: margin, right: margin },
    styles: { font: 'NotoSans', fontSize: 7.5, cellPadding: 2.5, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: [8, 26, 56], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
    footStyles: { fillColor: [239, 246, 255], textColor: [8, 26, 56], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 11, halign: 'center' },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 34, halign: 'right' },
      3: { cellWidth: 34, halign: 'right' },
      4: { cellWidth: 39, halign: 'right' }
    }
  });

  const words = amountInIndianWords(amounts.grandTotalPaise);
  const wordsLines = doc.splitTextToSize(words, contentWidth - 6);
  const wordsBoxHeight = Math.max(16, 12 + wordsLines.length * 4);
  const wordsTop = doc.lastAutoTable.finalY + 5;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, wordsTop, contentWidth, wordsBoxHeight, 'FD');
  doc.setTextColor(71, 85, 105);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(8);
  doc.text('TOTAL AMOUNT IN WORDS', margin + 3, wordsTop + 5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8.5);
  doc.text(wordsLines, margin + 3, wordsTop + 11);

  autoTable(doc, {
    startY: wordsTop + wordsBoxHeight + 5,
    head: [['TAXABLE VALUE', 'IGST RATE', 'IGST AMOUNT', 'TOTAL TAX']],
    body: [[
      formatInr(amounts.planPricePaise / 100),
      '18%',
      formatInr(amounts.igstPaise / 100),
      formatInr(amounts.igstPaise / 100)
    ]],
    theme: 'grid',
    margin: { left: margin, right: margin },
    styles: { font: 'NotoSans', fontSize: 7.5, cellPadding: 2.5, halign: 'right' },
    headStyles: { fillColor: [11, 77, 162], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' }
  });

  let footerY = doc.lastAutoTable.finalY + 7;
  if (footerY + 8 > pageHeight - 8) {
    doc.addPage();
    footerY = 16;
  }
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, footerY, pageWidth - margin, footerY);
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.5);
  doc.text('Computer-generated invoice', margin, footerY + 5);
  return doc;
};

export const generateReceiptPdf = (data, fontBase64) => {
  const { profile, subscription, plan, payment, amounts, generatedAt, companySettings } = data;
  if (!subscription.manual_payment_confirmed || !payment.manual_payment_confirmed) {
    throw new Error('A receipt requires manual Admin payment confirmation.');
  }
  if (!payment.receipt_number) throw new Error('The assigned payment receipt number is unavailable.');
  if (!generatedAt) throw new Error('The payment confirmation date is unavailable.');

  const doc = new jsPDF({ format: 'a4', unit: 'mm' });
  configurePdfFont(doc, fontBase64);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const planName = plan.name || subscription.plan_name || 'Unavailable';
  const duration = getDuration(plan, subscription);
  const companyAddress = joinAddress([
    companySettings.company_address_line_1,
    companySettings.company_address_line_2,
    companySettings.company_city,
    companySettings.company_country,
    companySettings.company_pin_code
  ]);
  const customerAddress = joinAddress([
    profile.address_line_1,
    profile.address_line_2,
    profile.city,
    profile.country,
    profile.pin_code
  ]);
  const companyDetails = [
    companySettings.company_name || 'Company name not configured',
    companyAddress || 'Address not configured',
    `Phone: ${companySettings.company_phone || 'Not configured'}`,
    `Email: ${companySettings.company_email || 'Not configured'}`,
    companySettings.company_gst_number ? `GSTIN: ${companySettings.company_gst_number}` : ''
  ].filter(Boolean).join('\n');
  const customerDetails = [
    profile.full_name || 'Registered User',
    profile.company_name,
    customerAddress || 'Address not provided',
    `Phone: ${profile.phone_number || 'Not provided'}`,
    `Email: ${profile.email || 'Not provided'}`,
    profile.gst_number ? `GST Number: ${profile.gst_number}` : ''
  ].filter(Boolean).join('\n');

  doc.setFillColor(8, 26, 56);
  doc.roundedRect(margin, 12, contentWidth, 27, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(15);
  doc.text('PAYMENT RECEIPT', margin + 6, 22);
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Receipt No: ${payment.receipt_number}`, pageWidth - margin - 6, 21, { align: 'right' });
  doc.text(`Receipt Date: ${formatInvoiceDate(generatedAt)}`, pageWidth - margin - 6, 31, { align: 'right' });

  autoTable(doc, {
    startY: 45,
    head: [['FROM', 'BILL TO']],
    body: [[companyDetails, customerDetails]],
    theme: 'grid',
    margin: { left: margin, right: margin },
    styles: { font: 'NotoSans', fontSize: 8, cellPadding: 3.5, overflow: 'linebreak', valign: 'top', minCellHeight: 28 },
    headStyles: { fillColor: [239, 246, 255], textColor: [8, 26, 56], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: contentWidth / 2 }, 1: { cellWidth: contentWidth / 2 } }
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 8,
    head: [['NO.', 'SUBSCRIPTION PLAN', 'PLAN AMOUNT', 'TAX RATE', 'IGST', 'TOTAL']],
    body: [[
      '1',
      `${planName}\nPlan details: ${duration}`,
      formatInr(amounts.planPricePaise / 100),
      '18%',
      formatInr(amounts.igstPaise / 100),
      formatInr(amounts.grandTotalPaise / 100)
    ]],
    foot: [[
      { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right' } },
      { content: formatInr(amounts.grandTotalPaise / 100), styles: { halign: 'right' } }
    ]],
    theme: 'grid',
    margin: { left: margin, right: margin },
    styles: { font: 'NotoSans', fontSize: 7.5, cellPadding: 2.5, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: [8, 26, 56], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
    footStyles: { fillColor: [239, 246, 255], textColor: [8, 26, 56], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 31, halign: 'right' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 29, halign: 'right' },
      5: { cellWidth: 31, halign: 'right' }
    }
  });

  const words = amountInIndianWords(amounts.grandTotalPaise);
  const wordsLines = doc.splitTextToSize(words, contentWidth - 8);
  let wordsTop = doc.lastAutoTable.finalY + 7;
  const wordsHeight = Math.max(19, wordsLines.length * 4 + 12);
  let statusTop = wordsTop + wordsHeight + 7;
  if (statusTop + 13 > pageHeight - margin) {
    doc.addPage();
    wordsTop = margin;
    statusTop = wordsTop + wordsHeight + 7;
  }
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, wordsTop, contentWidth, wordsHeight, 1.5, 1.5, 'FD');
  doc.setTextColor(71, 85, 105);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(8);
  doc.text('AMOUNT IN WORDS', margin + 4, wordsTop + 6);
  doc.setTextColor(15, 23, 42);
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8.5);
  doc.text(wordsLines, margin + 4, wordsTop + 13);

  doc.setFillColor(220, 252, 231);
  doc.setDrawColor(134, 239, 172);
  doc.roundedRect(margin, statusTop, contentWidth, 13, 1.5, 1.5, 'FD');
  doc.setTextColor(22, 101, 52);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(9);
  doc.text('PAYMENT STATUS: PAID', margin + 4, statusTop + 8.5);
  return doc;
};
