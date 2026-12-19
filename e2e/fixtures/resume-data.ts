// Plain-text fixture generator: offsets describe a genuine PDF, not a mocked parser result.
export function resumePdf(text = 'Meera Pillai - Backend Engineer. Built reliable TypeScript services.') {
  const stream = text ? `BT /F1 12 Tf 50 700 Td (${text}) Tj ET` : '';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  return pdfDocument(objects);
}

// Standard password-protected blank document, generated with pypdf 6.0.0.
export function encryptedResumePdf() {
  return pdfDocument(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
    '<< /V 2 /R 3 /Length 128 /P 4294967292 /Filter /Standard /O <57ad1d67da67e319e58c3da463f2978788c3304b39f56bccf7a959725c99fb86> /U <40afc64137e35dc46a373c4d772fb00b28bf4e5e4e758a4164004e56fffa0108> >>'],
    '/Encrypt 4 0 R /ID [<3561313262376437383561366435353735363962623730643234323261373039> <3561313262376437383561366435353735363962623730643234323261373039>]');
}

function pdfDocument(objects: string[], trailer = '') {
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
