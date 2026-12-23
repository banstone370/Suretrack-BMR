import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { BMRTemplate, type IBMRTemplate } from '../models/BMRTemplate.js';
import { BMRTemplateVersion } from '../models/BMRTemplateVersion.js';
import { BMRTemplateApproval } from '../models/BMRTemplateApproval.js';
import { BMRProductAssignment } from '../models/BMRProductAssignment.js';
import { Product, type IProduct } from '../models/Product.js';
import { User } from '../models/User.js';
import { writeAudit } from '../audit/auditLogger.js';
import { ASSET_URL_PREFIX, BMR_ASSET_ROOT } from '../pdf/bmrDocumentEngine.js';
import type { AuthUser } from '../types/express.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Exact Introducer Needle BMR transcribed from:
 *   Suretech Medical Inc. Batch Manufacturing Record
 *   Doc ID: SU/BMR/026 | Issue No.: 01 | Effective Date: 27/11/2021
 *
 * The source is a controlled BMR. The PRODUCTION ENGG | QUALITY ANALYSIS
 * sign-off block is rendered by the fixed page-bottom footer band on every
 * page, and content flows continuously without forced page breaks.
 */
export const INTRODUCER_NEEDLE_BMR_NAME = 'Introducer Needle';
export const INTRODUCER_NEEDLE_BMR_DOC_ID = 'SU/BMR/026';
export const INTRODUCER_NEEDLE_BMR_ISSUE_NO = '01';
export const INTRODUCER_NEEDLE_BMR_EFFECTIVE_DATE = '2021-11-27';
export const INTRODUCER_NEEDLE_LABEL_FILE = '678ccdbe419fecd90fda4325.png';
export const INTRODUCER_NEEDLE_LABEL_URL = `${ASSET_URL_PREFIX}${INTRODUCER_NEEDLE_LABEL_FILE}`;
export const INTRODUCER_NEEDLE_PRODUCT_NAME = 'INTRODUCER NEEDLE';
export const INTRODUCER_NEEDLE_PRODUCT_CATALOGUE_NO = 'IN-001';

const LABEL_SOURCE = path.resolve(__dirname, '../../assets/introducer-needle-product-label.png');

type El = Record<string, any>;
type Align = 'left' | 'center' | 'right';
type ColDef = [key: string, label: string, width: number, type?: string, align?: Align, defaultValue?: string];

const DARK = '#14212b';
const MUTED = '#4a5a66';

function el(id: string, type: string, props: Record<string, any> = {}): El {
  return { id, type, props };
}

function paragraph(id: string, text: string, extra: Record<string, any> = {}): El {
  return el(id, 'paragraph', { text, fontSize: 8.9, color: DARK, margin: 3, ...extra });
}

function headingLine(id: string, text: string, extra: Record<string, any> = {}): El {
  return paragraph(id, text, {
    bold: true,
    underline: true,
    fontSize: 9.1,
    color: DARK,
    margin: 3,
    ...extra,
  });
}

function numberedList(id: string, items: string[]): El {
  return el(id, 'numberedList', { items, fontSize: 8.5, color: DARK, margin: 4 });
}

function fieldEl(id: string, type: string, label: string, extra: Record<string, any> = {}): El {
  return el(id, type, {
    label,
    binding: '',
    width: 100,
    fontSize: 8.9,
    layout: 'inline',
    ...extra,
  });
}

function signatureEl(
  id: string,
  label: string,
  extra: Record<string, any> = {},
  signatureRole?: string,
): El {
  return el(id, 'signature', {
    label,
    width: 100,
    showStatement: false,
    margin: 0,
    ...(signatureRole ? { signatureRole } : {}),
    ...extra,
  });
}

function columnsEl(
  id: string,
  widths: number[],
  gap: number,
  margin: number,
  columns: Array<{ key: string; elements: El[] }>,
): El {
  return {
    id,
    type: 'columns',
    props: { widths, gap, margin },
    columns: columns.map((col) => ({ id: `${id}_${col.key}`, elements: col.elements })),
  };
}

function tableEl(
  id: string,
  cols: ColDef[],
  opts: {
    rows: number;
    minRowHeight?: number;
    fontSize?: number;
    headerFontSize?: number;
    cellPadding?: number;
    title?: string;
    width?: number;
    rowsFromColumn?: string;
    lockRows?: boolean;
  },
): El {
  // The source PDF's first "Sr. No." column is reproduced by the automatic
  // row-number column (with its number format), so only real data columns are
  // authored here. The width of the removed Sr. No. column is carried over.
  const srCol = cols.find((c) => c[0] === 'sr_no');
  const rowNumberWidth = srCol ? srCol[2] : 6;
  const rowNumberFormat = srCol && String(srCol[5] ?? '').includes('.') ? 'paddedDot' : 'plain';
  const dataCols = cols.filter((c) => c[0] !== 'sr_no');
  const columns = dataCols.map(([key, label, width, type = 'text', align = 'left', defaultValue = '']) => ({
    id: `${id}__${key}`,
    key,
    label,
    type,
    width,
    align,
    binding: '',
    options: [],
    formula: '',
    required: false,
    defaultValue,
  }));
  return el(id, 'table', {
    tableKind: 'custom',
    title: opts.title ?? '',
    columns,
    dataSource: 'manual',
    rows: opts.rows,
    repeatable: true,
    showRowNumbers: Boolean(srCol),
    ...(srCol
      ? {
          rowNumberLabel: 'Sr. No.',
          rowNumberFormat,
          rowNumberWidth,
          rowNumberStart: 0,
        }
      : {}),
    rowsFromColumn: opts.rowsFromColumn ?? '',
    lockRows: opts.lockRows === true,
    repeatHeader: true,
    headerStyle: {
      bg: '#eef2f5',
      color: DARK,
      bold: true,
      fontSize: opts.headerFontSize ?? 7.9,
    },
    borderColor: '#334155',
    borderWidth: 0.65,
    cellPadding: opts.cellPadding ?? 3.5,
    fontSize: opts.fontSize ?? 8.1,
    color: DARK,
    minRowHeight: opts.minRowHeight ?? 24,
    merges: [],
    conditionalFormats: [],
    width: opts.width ?? 100,
  });
}

/** Source line-clearance row: Checked by ______ Verified by ______. */
function lineClearanceBlock(
  prefix: string,
  roles: { checked?: string; verified?: string } = {},
): El {
  return columnsEl(`${prefix}_clearance`, [50, 50], 10, 4, [
    {
      key: 'checked',
      elements: [signatureEl(`${prefix}_checked_sig`, 'Checked by', {}, roles.checked ?? 'DONE_BY')],
    },
    {
      key: 'verified',
      elements: [
        signatureEl(`${prefix}_verified_sig`, 'Verified by', {}, roles.verified ?? 'CHECKED_BY'),
      ],
    },
  ]);
}

function section(
  id: string,
  title: string,
  elements: El[],
  extra: Record<string, any> = {},
): Record<string, any> {
  return {
    id,
    key: id.toUpperCase(),
    title,
    hidden: false,
    pageBreakBefore: false,
    instructions: '',
    elements,
    ...extra,
  };
}

/** Builds the exact Introducer Needle BMR JSON document. */
export function buildIntroducerNeedleBmrDocument(labelUrl = INTRODUCER_NEEDLE_LABEL_URL): Record<string, any> {
  const batchDetails = section('sec_batch_details', 'Batch Details', [
    {
      id: 'bd_box',
      type: 'container',
      props: { padding: 7, margin: 4, borderWidth: 0.8, borderColor: DARK, bg: '#ffffff' },
      elements: [
        columnsEl('bd_grid', [55, 45], 10, 0, [
          {
            key: 'left',
            elements: [
              fieldEl('bd_product_name', 'text', 'PRODUCT NAME', { binding: 'batch.productName' }),
              fieldEl('bd_catalogue_no', 'text', 'CATALOGUE NO.', { binding: 'batch.catalogueNo' }),
              fieldEl('bd_batch_no', 'text', 'BATCH NO.', { binding: 'batch.batchNo' }),
              fieldEl('bd_batch_size', 'text', 'BATCH SIZE', { binding: 'batch.batchSize' }),
            ],
          },
          {
            key: 'right',
            elements: [
              el('bd_spacer', 'spacer', { height: 34 }),
              fieldEl('bd_mfg_date', 'date', 'MFG/STR DATE', { binding: 'batch.manufacturingDate' }),
              fieldEl('bd_expiry_date', 'date', 'EXPIRY DATE', { binding: 'batch.expiryDate' }),
            ],
          },
        ]),
      ],
    },
  ]);

  const rawMaterialQc = section('sec_quality_checking_raw_material', 'QUALITY CHECKING OF RAW MATERIAL', [
    headingLine('qc_instr_heading', 'GENERAL INSTRUCTION FOR QUALITY CHECKING', { align: 'center' }),
    numberedList('qc_instr_list', [
      'Check quality of each material as per approved specification for the respective material.',
      'Material which is approved to be used for manufacturing.',
      'Rejected material should be kept separate with appropriate status labeling',
    ]),
    tableEl(
      'qc_table',
      [
        ['sr_no', 'Sr. No.', 6, 'text', 'center', '01.'],
        // The process names are pre-printed on the controlled form; the batch
        // user fills only the remaining observation/signature columns.
        ['process', 'PROCESS', 27, 'text', 'left', 'Hub checking\nBevel checking\nGuide Wire passing\nVisual Inspection:- For Dust, Burrs and Foreign Particles.'],
        ['done_on', 'DONE ON', 10, 'date', 'center'],
        ['start_time', 'START TIME', 10, 'time', 'center'],
        ['end_time', 'END TIME', 10, 'time', 'center'],
        ['observation', 'OBSERVATION / NOTE', 15],
        ['done_by', 'DONE BY', 11],
        ['checked_by', 'CHECKED BY', 11],
      ],
      { rows: 4, rowsFromColumn: 'process', lockRows: true, minRowHeight: 30 },
    ),
  ]);

  const rawMaterialConsumption = section('sec_raw_material_consumption', 'RAW MATERIAL CONSUMPTION RECORD', [
    headingLine('rmc_instr_heading', 'GENERAL INSTRUCTION FOR ISSUE OF RAW MATERIAL', { align: 'center' }),
    numberedList('rmc_instr_list', [
      'Please ensure that the area is clean and dust free.',
      'No previous batch material lying in the area',
      'Issue material on the basis of First In First out (FIFO system)',
    ]),
    tableEl(
      'rmc_table',
      [
        ['sr_no', 'Sr. No.', 6, 'text', 'center', '01.'],
        // Both material names are pre-printed in the source form's single row.
        ['raw_material_name', 'RAW MATERIAL NAME', 21, 'textarea', 'left', '1. S.S.\n2. K RESIN'],
        ['batch_no', 'BATCH NO', 10],
        ['quality_checked_on', 'QUALITY CHECKED ON', 12, 'date', 'center'],
        ['quantity_issued_by', 'QUANTITY ISSUED BY', 13],
        ['req_slip_no', 'REQ. SLIP NO', 10],
        ['issued_by', 'ISSUED BY', 14],
        ['checked_by', 'CHECKED BY', 14],
      ],
      { rows: 1, minRowHeight: 36 },
    ),
  ]);

  const manufacturing = section('sec_manufacturing_process', 'MANUFACTURING PROCESS:', [
    headingLine('mfg_instr_heading', 'GENERAL INSTRUCTION FOR MANUFACTURING PROCESS', { align: 'center' }),
    numberedList('mfg_instr_list', [
      'Ensure removal of previous lot material before start of manufacturing process for the next lot.',
      'Ensure that manufacturing area is cleaned as specified in the SOP',
      'Ensure that equipment and machines are clean.',
      'Ensure that the required materials for manufacturing are issued.',
      'Use personnel protective wear like hand gloves, nose mask before the start of the manufacturing process.',
      'Ensure that AHU of the manufacturing area is ON.',
      'Take line clearance as specified in SOP before starting the manufacturing activity',
    ]),
    headingLine('mfg_clearance_heading', 'RECORD FOR AREA/EQUIPMENT LINE CLEARANCE FOR MANUFACTURING PROCESS'),
    lineClearanceBlock('mfg', { checked: 'CHECKED_BY', verified: 'VERIFIED_BY' }),
    tableEl(
      'mfg_table',
      [
        ['sr_no', 'Sr. No.', 6, 'text', 'center', '01.'],
        ['process', 'PROCESS', 55, 'text', 'left', 'The Introducer needle is Ready.'],
        ['done_on', 'DONE ON', 10, 'date', 'center'],
        ['start_time', 'START TIME', 10, 'time', 'center'],
        ['end_time', 'END TIME', 9, 'time', 'center'],
        ['done_by', 'DONE BY', 10],
      ],
      { rows: 1, rowsFromColumn: 'process', lockRows: true, minRowHeight: 28 },
    ),
    fieldEl('mfg_total_manufactured', 'text', 'Total quantity manufactured'),
    fieldEl('mfg_total_rejected', 'text', 'Total quantity rejected during manufacturing process.'),
    signatureEl('mfg_verified_by', 'Verified by', { width: 62, margin: 2 }, 'VERIFIED_BY'),
  ], {
    signatureMode: 'BOTH',
    signRoles: [
      { id: 'DONE_BY', label: 'Done By', userId: '' },
      { id: 'CHECKED_BY', label: 'Checked By', userId: '' },
      { id: 'VERIFIED_BY', label: 'Verified By', userId: '' },
    ],
  });

  const inprocessQc = section('sec_inprocess_quality_checking', 'INPROCESS QUALITY CHECKING:', [
    tableEl(
      'ipqc_table',
      [
        ['sr_no', 'Sr. No.', 7, 'text', 'center', '01.'],
        ['process', 'PROCESS', 39, 'text', 'left', 'The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
        ['done_on', 'DONE ON', 11, 'date', 'center'],
        ['observation', 'OBSERVATION / NOTE:', 27],
        ['done_by', 'DONE BY', 16],
      ],
      { rows: 1, rowsFromColumn: 'process', lockRows: true, minRowHeight: 34 },
    ),
    fieldEl('ipqc_total_inspected', 'text', 'Total quantity inspected'),
    fieldEl('ipqc_total_rejected', 'text', 'Total quantity rejected during quality checking process.'),
    fieldEl('ipqc_total_good', 'text', 'Total good quantity'),
    signatureEl('ipqc_verified_by', 'Verified by', { width: 62, margin: 2 }, 'CHECKED_BY'),
  ]);

  const packing = section('sec_packing_record', 'PACKING RECORD', [
    headingLine('pack_instr_heading', 'GENERAL INSTRUCTIONS FOR PACKING PROCESS', { align: 'center' }),
    numberedList('pack_instr_list', [
      'Follow the packing procedure as specified in the SOP.',
      'Ensure removal of previous lot material before start of packing process for the next lot',
      'Take line clearance before starting any new packing operation and carry out in process checks during packing process.',
      'Ensure that the area for packing is clean.as specified in the SOP.',
      'Ensure that the equipment required for packing process is clean.',
      'Use personnel protective wear like hand gloves, nose mask before the start of packing process.',
      'Ensure that AHU of the packing area is ON',
    ]),
    headingLine('pack_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR PACKING PROCESS'),
    lineClearanceBlock('pack'),
    tableEl(
      'pack_table',
      [
        ['sr_no', 'Sr. No.', 6, 'text', 'center', '01.'],
        ['date_of_packing', 'Date of packing', 11, 'date', 'center'],
        ['quantity_of_pouch_taken', 'Quantity Of Pouch Taken', 15],
        ['quantity_of_device_packed', 'Quantity Of Device Packed', 16],
        ['no_of_pouches_damaged', 'No. Of Pouches Damaged', 15],
        ['done_by', 'Done by', 17],
        ['checked_by', 'Checked by', 20],
      ],
      { rows: 1, minRowHeight: 28 },
    ),
  ]);

  const sealing = section('sec_sealing_record', 'SEALING RECORD', [
    headingLine('seal_instr_heading', 'GENERAL INSTRUCTIONS FOR SEALING PROCESS', { align: 'center' }),
    numberedList('seal_instr_list', [
      'At 200°C For Paper Pouch, Operation done As Per SOP/MF/011',
      'At 150°C For Tyvek Pouch, Operation done As Per SOP/MF/011',
      'Ensure removal of previous lot material before start of sealing process for the next lot',
    ]),
    headingLine('seal_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR SEALING PROCESS'),
    lineClearanceBlock('seal'),
    tableEl(
      'seal_table',
      [
        ['sr_no', 'Sr. No.', 6, 'text', 'center', '01.'],
        ['date_of_sealing', 'Date of sealing', 11, 'date', 'center'],
        ['quantity_of_devices_sealed', 'Quantity Of Devises Sealed', 19],
        ['total_damages', 'Total Damages In The Process', 19],
        ['done_by', 'Done by', 21],
        ['checked_by', 'Checked by', 24],
      ],
      { rows: 1, minRowHeight: 28 },
    ),
  ]);

  const visualInspection = section(
    'sec_visual_inspection',
    'VISUAL INSPECTION FOR DUST/FOREIGN PARTICLES',
    [
      numberedList('vis_instr_list', [
        'Carry out visual inspection process as specified in the SOP.',
        'Ensure removal of previous lot material before start of visual inspection process for the next lot',
      ]),
      headingLine('vis_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR VISUAL INSPECTION PROCESS'),
      lineClearanceBlock('vis'),
      tableEl(
        'vis_table',
        [
          ['sr_no', 'Sr. No.', 7, 'text', 'center', '01.'],
          ['date_of_visual_inspection', 'Date of visual inspection', 13, 'date', 'center'],
          ['total_units_checked', 'Total number of units checked', 14],
          ['units_with_white_particles', 'Number of units with white particles found', 17],
          ['total_good_units', 'Total number of good units found', 15],
          ['done_by', 'Done by', 15],
          ['checked_by', 'Checked by', 19],
        ],
        { rows: 1, minRowHeight: 34 },
      ),
    ],
  );

  const sterilization = section('sec_sterilization_record', 'STERILIZATION RECORD', [
    headingLine('ster_instr_heading', 'GENERAL INSTRUCTIONS FOR STERILIZATION PROCESS', { align: 'center' }),
    numberedList('ster_instr_list', [
      'Carry out sterilization process as specified in the SOP.',
      'Ensure removal of previous lot material from the sterilizer before start of sterilization of the next lot.',
      'verify the certificate of analysis of ETO cartridge',
    ]),
    headingLine('ster_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR THE ETO STERILIZER'),
    lineClearanceBlock('ster'),
    paragraph('ster_params_note', 'ETO sterilization process parameters', { fontSize: 8.9, color: MUTED, margin: 3 }),
    paragraph('ster_eto_heading', 'ETO STERILIZATION AT 55°C, for 4hrs', {
      bold: true,
      fontSize: 9.1,
      align: 'center',
      margin: 3,
    }),
    paragraph('ster_eto_cartridge', '40gm ETO gas cartridge used per lot', { fontSize: 8.9, margin: 3 }),
    paragraph('ster_eto_operation', 'OPERATION OF ETO MACHINE AS PER SOP/MF/008', { fontSize: 8.9, margin: 4 }),
    tableEl(
      'ster_eto_table',
      [
        ['date', 'DATE', 12, 'date', 'center'],
        ['quantity', 'QUANTITY', 16],
        ['start_time', 'START TIME', 14, 'time', 'center'],
        ['end_time', 'END TIME', 14, 'time', 'center'],
        ['operator', 'OPERATOR', 22],
        ['checked_by', 'CHECKED BY', 22],
      ],
      { rows: 1, minRowHeight: 34 },
    ),
    paragraph('ster_cart_heading', 'ETO CARTRIDGE DETAILS', {
      bold: true,
      underline: true,
      fontSize: 9.1,
      align: 'center',
      margin: 5,
    }),
    tableEl(
      'ster_cart_table',
      [
        ['batch_no', 'BATCH NO', 34],
        ['received_on', 'RECEIVED ON', 33, 'date', 'center'],
        ['expiry_date', 'EXPIRY DATE', 33, 'date', 'center'],
      ],
      { rows: 1, minRowHeight: 29 },
    ),
  ]);

  const labelling = section('sec_batch_labelling_record', 'BATCH LABELLING RECORD', [
    headingLine('lab_instr_heading', 'GENERAL INSTRUCTIONS FOR LABELLING PROCESS', { align: 'center' }),
    numberedList('lab_instr_list', [
      'Carry out labeling process as specified in the SOP.',
      'Ensure removal of previous lot material from the labeling area before start of labeling of the next lot.',
      'Verify the correct labels and its required quantity is received.',
    ]),
    headingLine('lab_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR THE LABELLING PROCESS'),
    lineClearanceBlock('lab'),
    paragraph('lab_activity_heading', 'RECORD OF LABELLING ACTIVITY', {
      bold: true,
      underline: true,
      fontSize: 9.4,
      align: 'center',
      margin: 5,
    }),
    columnsEl('lab_activity_grid', [50, 50], 12, 2, [
      {
        key: 'left',
        elements: [
          fieldEl('lab_labels_printed_by', 'text', 'LABELS PRINTED BY'),
          fieldEl('lab_no_devices_labelled', 'number', 'NO. OF DEVICES LABELLED'),
          fieldEl('lab_done_on', 'date', 'DONE ON'),
          signatureEl('lab_checked_by', 'Checked by', { width: 74, margin: 2 }, 'CHECKED_BY'),
        ],
      },
      {
        key: 'right',
        elements: [
          fieldEl('lab_no_labels_printed', 'number', 'NO. OF LABELS PRINTED'),
          fieldEl('lab_no_labels_destroyed', 'text', 'NO. OF LABELS DESTROYED'),
          el('lab_activity_spacer', 'spacer', { height: 24 }),
          signatureEl('lab_verified_by', 'Verified by', { width: 74, margin: 2 }, 'CHECKED_BY'),
        ],
      },
    ]),
  ]);

  const sterilityTest = section('sec_sterility_test_record', 'STERILITY TEST RECORD', [
    columnsEl('st_grid', [52, 48], 12, 2, [
      {
        key: 'left',
        elements: [
          paragraph('st_sop', 'AS PER SOP NO. SOP/QC/018', { fontSize: 8.8, margin: 5 }),
          fieldEl('st_done_on', 'date', 'DONE ON'),
          fieldEl('st_result', 'text', 'RESULT'),
        ],
      },
      {
        key: 'right',
        elements: [
          fieldEl('st_sample_quantity', 'text', 'SAMPLE QUANTITY'),
          fieldEl('st_report_no', 'text', 'REPORT NO'),
          signatureEl('st_checked_by', 'CHECKED BY', { width: 74, margin: 2 }, 'CHECKED_BY'),
        ],
      },
    ]),
  ]);

  const betTest = section('sec_bet_test_record', 'BET TEST RECORD', [
    columnsEl('bet_grid', [52, 48], 12, 2, [
      {
        key: 'left',
        elements: [
          paragraph('bet_sop', 'AS PER SOP NO.- SOP/QC/026', { fontSize: 8.8, margin: 5 }),
          fieldEl('bet_done_on', 'date', 'DONE ON'),
          fieldEl('bet_result', 'text', 'RESULT'),
        ],
      },
      {
        key: 'right',
        elements: [
          fieldEl('bet_sample_quantity', 'text', 'SAMPLE QUANTITY'),
          fieldEl('bet_report_no', 'text', 'REPORT NO'),
          signatureEl('bet_checked_by', 'CHECKED BY', { width: 74, margin: 2 }, 'CHECKED_BY'),
        ],
      },
    ]),
  ]);

  const controlSample = section('sec_control_sample_record', 'CONTROL SAMPLE RECORD', [
    columnsEl('cs_grid', [52, 48], 12, 2, [
      {
        key: 'left',
        elements: [
          fieldEl('cs_sample_retained', 'yesno', 'SAMPLE RETAINED'),
          signatureEl('cs_done_by', 'DONE BY', { width: 74, margin: 2 }, 'DONE_BY'),
        ],
      },
      {
        key: 'right',
        elements: [
          fieldEl('cs_sample_quantity', 'text', 'SAMPLE QUANTITY'),
          signatureEl('cs_checked_by', 'CHECKED BY', { width: 74, margin: 2 }, 'CHECKED_BY'),
        ],
      },
    ]),
  ]);

  const batchPacking = section('sec_batch_packing_record', 'BATCH PACKING RECORD', [
    paragraph('bp_heading', 'AFTER COMPLIANCE MATERIAL SHIFTED TO FINISHED GOODS', {
      bold: true,
      underline: true,
      fontSize: 9.1,
      align: 'center',
      margin: 4,
    }),
    el('bp_spacer', 'spacer', { height: 4 }),
    columnsEl('bp_fields_grid', [50, 50], 12, 2, [
      {
        key: 'left',
        elements: [fieldEl('bp_no_finished_products', 'number', 'NO. OF FINISHED PRODUCTS')],
      },
      {
        key: 'right',
        elements: [fieldEl('bp_date_transfer_fg', 'date', 'DATE OF TRANSFER TO F.G')],
      },
    ]),
    headingLine('bp_note_heading', 'Finished goods transfer note number and date'),
    fieldEl('bp_note_reference', 'text', ''),
  ]);

  const productLabel = section(
    'sec_lable_of_the_product',
    'LABLE OF THE PRODUCT:-',
    [
      el('pl_label_image', 'productLabel', {
        src: labelUrl,
        width: 146,
        align: 'left',
        caption: '',
        placeholder: 'Introducer Needle product label',
        margin: 4,
      }),
    ],
  );

  const dispatch = section(
    'sec_material_dispatch_record',
    'MATERIAL DISPATCH RECORD',
    [
      tableEl(
        'disp_table',
        [
          ['customer_name', 'NAME OF CUSTOMER', 40],
          ['bill_no', 'BILL NO.', 16],
          ['date_of_dispatch', 'DATE OF DISPATCH', 20, 'date', 'center'],
          ['qty_dispatched', 'QTY DISPATCHED', 24, 'number', 'center'],
        ],
        { rows: 6, minRowHeight: 28 },
      ),
      paragraph('disp_signatory', 'Authorized Signatory\n(PRODUCTION ENGG)', {
        bold: true,
        fontSize: 8.9,
        margin: 5,
      }),
    ],
  );

  return {
    schemaVersion: 1,
    page: {
      size: 'A4',
      orientation: 'portrait',
      margins: { top: 27, right: 14, bottom: 22, left: 14 },
      background: '#ffffff',
    },
    header: {
      show: true,
      companyName: 'SURETECH MEDICAL INC.',
      companyAddress: '333 Khurana Compound, I.B. Patel Road, Goregaon East, Mumbai-400063',
      title: 'BATCH MANUFACTURING RECORD',
      logoUrl: '',
      logoWidth: 16,
      logoHeight: 16,
      logoAlign: 'left',
      accentColor: DARK,
      showMeta: true,
      docLabel: 'Doc ID',
      issueLabel: 'Issue No',
      revisionLabel: 'Revision No',
      effectiveLabel: 'Effective Date',
      height: 24,
    },
    footer: {
      show: true,
      leftText: '',
      centerText: '',
      rightText: '',
      showPageNumbers: true,
      pageNumberFormat: 'Page {page} of {pages}',
      height: 12,
      signoffEnabled: true,
      signoffLabels: ['PRODUCTION ENGG', 'QUALITY ANALYSIS'],
      signoffHeight: 20,
    },
    sections: [
      batchDetails,
      rawMaterialQc,
      rawMaterialConsumption,
      manufacturing,
      inprocessQc,
      packing,
      sealing,
      visualInspection,
      sterilization,
      labelling,
      sterilityTest,
      betTest,
      controlSample,
      batchPacking,
      productLabel,
      dispatch,
    ],
  };
}

/** Copies the embedded label crop into the runtime asset folder served by the PDF engine. */
export function ensureIntroducerNeedleLabelAsset(): string {
  const dest = path.join(BMR_ASSET_ROOT, INTRODUCER_NEEDLE_LABEL_FILE);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(BMR_ASSET_ROOT, { recursive: true });
    fs.copyFileSync(LABEL_SOURCE, dest);
  }
  return dest;
}

function actorFromUser(user: { _id: unknown; id?: string; employeeId: string; name: string; email: string; role: string }): AuthUser {
  return {
    id: String(user._id ?? user.id ?? ''),
    employeeId: user.employeeId,
    name: user.name,
    email: user.email,
    role: user.role as AuthUser['role'],
  };
}

async function createAndPublishExactTemplate(actor: AuthUser, adminId?: Types.ObjectId) {
  const document = buildIntroducerNeedleBmrDocument();
  const template = await BMRTemplate.create({
    name: INTRODUCER_NEEDLE_BMR_NAME,
    description:
      'Batch Manufacturing Record for Introducer Needle - Suretech Medical Inc. (Doc ID SU/BMR/026, Issue No. 01, Effective Date 27/11/2021)',
    status: 'DRAFT',
    docId: INTRODUCER_NEEDLE_BMR_DOC_ID,
    issueNo: INTRODUCER_NEEDLE_BMR_ISSUE_NO,
    revisionNo: 1,
    effectiveDate: INTRODUCER_NEEDLE_BMR_EFFECTIVE_DATE,
    document,
    version: 0,
    createdBy: adminId,
    updatedBy: adminId,
  });

  const snapshot = async (
    status: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED',
    changeNote: string,
    extra: Record<string, unknown> = {},
  ) => {
    template.version = (template.version ?? 0) + 1;
    const version = await BMRTemplateVersion.create({
      templateId: template._id,
      version: template.version,
      revisionNo: template.revisionNo,
      issueNo: template.issueNo,
      docId: template.docId,
      effectiveDate: template.effectiveDate,
      status,
      name: template.name,
      document: JSON.parse(JSON.stringify(template.document ?? {})),
      changeNote,
      createdBy: adminId,
      createdByName: actor.name,
      ...extra,
    });
    return version;
  };

  // 1. Initial draft snapshot.
  const draft = await snapshot('DRAFT', 'Initial draft');
  template.draftVersionId = draft._id as Types.ObjectId;
  await template.save();

  // 2. Submit for review.
  template.status = 'IN_REVIEW';
  template.updatedBy = adminId;
  await BMRTemplateVersion.updateMany(
    { templateId: template._id, status: { $in: ['DRAFT', 'IN_REVIEW'] } },
    { $set: { status: 'SUPERSEDED' } },
  );
  const review = await snapshot('IN_REVIEW', 'Submitted for review', {
    submittedBy: adminId,
    submittedAt: new Date(),
  });
  template.draftVersionId = review._id as Types.ObjectId;
  await template.save();
  await BMRTemplateApproval.create({
    templateId: template._id,
    versionId: review._id,
    version: review.version,
    revisionNo: template.revisionNo,
    action: 'SUBMIT_REVIEW',
    role: actor.role,
    designation: 'Administrator',
    userId: adminId,
    userName: actor.name,
    employeeId: actor.employeeId,
    comment: 'Initial controlled issue transcribed from SU/BMR/026.',
    statement: 'Submitted BMR template for review and approval',
    method: 'SYSTEM',
  });
  await writeAudit({
    actor,
    action: 'SUBMIT_BMR_TEMPLATE_REVIEW',
    entityType: 'BMRTemplate',
    entityId: template.id,
    oldValue: { status: 'DRAFT' },
    newValue: { status: 'IN_REVIEW', docId: template.docId, version: template.version },
    reason: 'Seeded exact Introducer Needle BMR template',
  });

  // 3. Approve.
  review.status = 'APPROVED';
  review.approvedBy = adminId;
  review.approvedByName = actor.name;
  review.approvedAt = new Date();
  await review.save();
  template.status = 'APPROVED';
  template.approvedVersionId = review._id as Types.ObjectId;
  await template.save();
  await BMRTemplateApproval.create({
    templateId: template._id,
    versionId: review._id,
    version: review.version,
    revisionNo: template.revisionNo,
    action: 'APPROVE',
    role: actor.role,
    designation: 'Administrator',
    userId: adminId,
    userName: actor.name,
    employeeId: actor.employeeId,
    comment: 'Approved during controlled template seeding.',
    statement: `I approve revision ${template.revisionNo} of ${template.name} for controlled use.`,
    method: 'SYSTEM',
  });
  await writeAudit({
    actor,
    action: 'APPROVE_BMR_TEMPLATE',
    entityType: 'BMRTemplate',
    entityId: template.id,
    oldValue: { status: 'IN_REVIEW' },
    newValue: { status: 'APPROVED', revisionNo: template.revisionNo, version: template.version },
    reason: 'Seeded exact Introducer Needle BMR template',
  });

  // 4. Publish issue 01 with the source effective date.
  await BMRTemplateVersion.updateMany(
    { templateId: template._id, status: 'PUBLISHED', _id: { $ne: review._id } },
    { $set: { status: 'SUPERSEDED' } },
  );
  review.status = 'PUBLISHED';
  review.issueNo = INTRODUCER_NEEDLE_BMR_ISSUE_NO;
  review.effectiveDate = INTRODUCER_NEEDLE_BMR_EFFECTIVE_DATE;
  review.publishedBy = adminId;
  review.publishedAt = new Date();
  await review.save();
  template.status = 'PUBLISHED';
  template.issueNo = INTRODUCER_NEEDLE_BMR_ISSUE_NO;
  template.effectiveDate = INTRODUCER_NEEDLE_BMR_EFFECTIVE_DATE;
  template.publishedVersionId = review._id as Types.ObjectId;
  template.approvedVersionId = undefined;
  template.updatedBy = adminId;
  await template.save();
  await BMRTemplateApproval.create({
    templateId: template._id,
    versionId: review._id,
    version: review.version,
    revisionNo: template.revisionNo,
    action: 'PUBLISH',
    role: actor.role,
    designation: 'Administrator',
    userId: adminId,
    userName: actor.name,
    employeeId: actor.employeeId,
    statement: `Published revision ${template.revisionNo}, issue ${template.issueNo}, effective ${template.effectiveDate}`,
    method: 'SYSTEM',
  });
  await writeAudit({
    actor,
    action: 'PUBLISH_BMR_TEMPLATE',
    entityType: 'BMRTemplate',
    entityId: template.id,
    oldValue: { status: 'APPROVED' },
    newValue: {
      status: 'PUBLISHED',
      revisionNo: template.revisionNo,
      issueNo: template.issueNo,
      effectiveDate: template.effectiveDate,
      version: template.version,
    },
  });

  return template;
}

function collectDocElements(elements: any[] | undefined, out: any[]) {
  for (const el of elements ?? []) {
    if (!el || typeof el !== 'object') continue;
    out.push(el);
    if (el.type === 'columns') {
      for (const col of el.columns ?? []) collectDocElements(col.elements, out);
    } else if (el.type === 'container') collectDocElements(el.elements, out);
  }
}

/** Version 1 authored Sr. No. as a data column; version 2 uses the automatic row-number column. */
function documentNeedsAutoSrNoUpgrade(document: Record<string, any> | undefined): boolean {
  if (!document) return true;
  const elements: any[] = [];
  for (const section of Array.isArray(document.sections) ? document.sections : []) {
    collectDocElements(section?.elements, elements);
  }
  const tables = elements.filter((el) => el.type === 'table');
  if (tables.length === 0) return false;
  return tables.some(
    (table) =>
      Array.isArray(table.props?.columns) &&
      table.props.columns.some((c: any) => String(c?.key ?? '') === 'sr_no') &&
      table.props?.showRowNumbers !== true,
  );
}

function documentNeedsPrintedTableContentUpgrade(document: Record<string, any> | undefined): boolean {
  if (!document) return true;
  const elements: any[] = [];
  for (const section of Array.isArray(document.sections) ? document.sections : []) {
    collectDocElements(section?.elements, elements);
  }
  const tables = elements.filter((el) => el.type === 'table');
  const tableById = (id: string) => tables.find((t) => t.id === id);
  const columnDefault = (table: any, key: string) =>
    String(
      (Array.isArray(table?.props?.columns) ? table.props.columns : []).find(
        (c: any) => String(c?.key ?? '') === key,
      )?.defaultValue ?? '',
    );
  const qc = tableById('qc_table');
  const rmc = tableById('rmc_table');
  const qcPrinted =
    qc?.props?.rowsFromColumn === 'process' && columnDefault(qc, 'process').includes('Hub checking');
  const rmcPrinted = columnDefault(rmc, 'raw_material_name').includes('K RESIN');
  return !qcPrinted || !rmcPrinted;
}

async function upgradePublishedTemplateInPlace(
  template: IBMRTemplate,
  actor: AuthUser,
  adminId: Types.ObjectId | undefined,
): Promise<boolean> {
  if (template.status !== 'PUBLISHED') return false;
  const document = buildIntroducerNeedleBmrDocument();
  const needsAutoSrNo = documentNeedsAutoSrNoUpgrade(template.document);
  const needsPrintedContent = documentNeedsPrintedTableContentUpgrade(template.document);
  if (!needsAutoSrNo && !needsPrintedContent) return false;

  // Supersede the old published snapshot and create a new published snapshot
  // with the upgraded document. Existing batches keep their captured snapshot.
  const nextVersion = (template.version ?? 0) + 1;
  await BMRTemplateVersion.updateMany(
    { templateId: template._id, status: 'PUBLISHED' },
    { $set: { status: 'SUPERSEDED' } },
  );
  const version = await BMRTemplateVersion.create({
    templateId: template._id,
    version: nextVersion,
    revisionNo: template.revisionNo,
    issueNo: template.issueNo,
    docId: template.docId,
    effectiveDate: template.effectiveDate,
    status: 'PUBLISHED',
    name: template.name,
    document: JSON.parse(JSON.stringify(document)),
    changeNote: [
      needsAutoSrNo ? 'Automatic Sr. No. table columns, rows-from-column defaults and section signature roles' : '',
      needsPrintedContent ? 'Pre-printed table content from controlled form (QC process steps and raw material names)' : '',
    ]
      .filter(Boolean)
      .join('; '),
    createdBy: adminId,
    createdByName: actor.name,
    publishedBy: adminId,
    publishedAt: new Date(),
  });
  template.document = document;
  template.version = nextVersion;
  template.publishedVersionId = version._id as Types.ObjectId;
  template.approvedVersionId = undefined;
  template.updatedBy = adminId;
  template.markModified('document');
  await template.save();
  await writeAudit({
    actor,
    action: 'UPGRADE_BMR_TEMPLATE',
    entityType: 'BMRTemplate',
    entityId: template.id,
    oldValue: { version: nextVersion - 1 },
    newValue: {
      version: nextVersion,
      change: needsPrintedContent && !needsAutoSrNo
        ? 'pre-printed table content from controlled form'
        : 'auto Sr. No. columns + signature roles + pre-printed table content',
      docId: template.docId,
      issueNo: template.issueNo,
      revisionNo: template.revisionNo,
    },
    reason: 'Idempotent Introducer Needle template enhancement',
  });
  console.log(`Upgraded published BMR template "${template.name}" to version ${nextVersion}`);
  return true;
}

/**
 * Idempotent boot seed:
 * - ensures the embedded product-label asset exists;
 * - creates + publishes the exact Introducer Needle BMR only when missing;
 * - upgrades the published exact template in place for auto Sr. No. tables;
 * - assigns it to INTRODUCER NEEDLE when that product has no controlled template yet.
 */
export async function ensureIntroducerNeedleBmrTemplate(): Promise<{
  template: IBMRTemplate | null;
  product: IProduct | null;
  created: boolean;
}> {
  ensureIntroducerNeedleLabelAsset();

  const admin = await User.findOne({ email: env.seedAdminEmail.toLowerCase() }).lean();
  const actor = admin
    ? actorFromUser(admin as any)
    : {
        id: '',
        employeeId: 'SYSTEM',
        name: 'System Seed',
        email: env.seedAdminEmail.toLowerCase(),
        role: 'ADMIN' as AuthUser['role'],
      };
  const adminId = admin?._id as Types.ObjectId | undefined;

  let template = await BMRTemplate.findOne({
    $or: [{ docId: INTRODUCER_NEEDLE_BMR_DOC_ID }, { name: INTRODUCER_NEEDLE_BMR_NAME }],
  });
  let created = false;
  if (!template) {
    template = await createAndPublishExactTemplate(actor, adminId);
    created = true;
    console.log(`Created and published BMR template: ${template.name} (${template.docId})`);
  } else {
    await upgradePublishedTemplateInPlace(template, actor, adminId);
  }

  const product =
    (await Product.findOne({ catalogueNo: INTRODUCER_NEEDLE_PRODUCT_CATALOGUE_NO })) ??
    (await Product.findOne({ name: INTRODUCER_NEEDLE_PRODUCT_NAME }));

  if (product && template.status === 'PUBLISHED' && !product.bmrTemplateId) {
    const conflicting = await BMRProductAssignment.findOne({ productId: product._id });
    if (!conflicting || String(conflicting.templateId) === template.id) {
      if (!conflicting) {
        await BMRProductAssignment.create({
          templateId: template._id,
          productId: product._id,
          assignedBy: adminId,
          assignedAt: new Date(),
        });
      }
      product.bmrTemplateId = template._id as Types.ObjectId;
      await product.save();
      await writeAudit({
        actor,
        action: 'ASSIGN_BMR_TEMPLATE',
        entityType: 'BMRTemplate',
        entityId: template.id,
        newValue: {
          productIds: [String(product._id)],
          products: [{ id: String(product._id), name: product.name, catalogueNo: product.catalogueNo }],
        },
      });
      console.log(`Assigned BMR template "${template.name}" to product ${product.catalogueNo}`);
    }
  }

  return { template, product, created };
}
