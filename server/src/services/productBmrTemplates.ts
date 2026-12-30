import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { normalizeDocument } from './bmrDocument.js';
import { BMRTemplate, type IBMRTemplate } from '../models/BMRTemplate.js';
import { BMRTemplateVersion } from '../models/BMRTemplateVersion.js';
import { BMRTemplateApproval } from '../models/BMRTemplateApproval.js';
import { BMRProductAssignment } from '../models/BMRProductAssignment.js';
import { Product } from '../models/Product.js';
import { ProcessTemplate } from '../models/ProcessTemplate.js';
import { User } from '../models/User.js';
import { writeAudit } from '../audit/auditLogger.js';
import type { AuthUser } from '../types/express.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LABEL_ROOT = path.resolve(__dirname, '../../assets/product-labels');

type El = Record<string, any>;
type Align = 'left' | 'center' | 'right';
type ColDef = [
  key: string,
  label: string,
  width: number,
  type?: string,
  align?: Align,
  defaultValue?: string,
  required?: boolean,
];

const DARK = '#14212b';

interface SealMode {
  mode: 'paper' | 'tyvek' | 'blister';
  temperatureC: number;
  sopRef: string;
}

interface ProductBmrSpec {
  key: string;
  templateName: string;
  productName: string;
  catalogueNo: string;
  size?: string;
  docId: string;
  issueNo?: string;
  effectiveDate: string;
  companyName?: string;
  defaultBatchSize: number;
  rawMaterials: string[];
  rmQcChecks: string[];
  manufacturingSteps: string[];
  ipqcChecks: string[];
  sealingModes: SealMode[];
  packingType: 'pouch' | 'blisterTray';
  etoGrams: number;
  etoSop: string;
  sterilitySop?: string;
  betSop?: string;
}

const PAPER_200_011: SealMode = { mode: 'paper', temperatureC: 200, sopRef: 'SOP/MF/011' };
const TYVEK_150_011: SealMode = { mode: 'tyvek', temperatureC: 150, sopRef: 'SOP/MF/011' };
const PAPER_200_009: SealMode = { mode: 'paper', temperatureC: 200, sopRef: 'SOP/MF/009' };
const TYVEK_150_009: SealMode = { mode: 'tyvek', temperatureC: 150, sopRef: 'SOP/MF/009' };
const BLISTER_105_028: SealMode = { mode: 'blister', temperatureC: 105, sopRef: 'SOP/MF/028' };
const BLISTER_95_028: SealMode = { mode: 'blister', temperatureC: 95, sopRef: 'SOP/MF/028' };

const GUIDEWIRE_STEPS = [
  'Cutting of HDPE tubing',
  'Setting of tubing (amount of cavity clip used, amount of advancer used)',
  'Checking the thickness of guidewire',
  'Insertion of Guide wire',
];

const PERM_CATH_RAW_MATERIALS = [
  'Purm Catheter',
  'Connector blue',
  'Connector red',
  'Small clamp',
  'Guide wire 0.035 x 70 cm J Tip',
  'Thumb scalpel #11 blue color',
  'Introducer needle 18G x 7 cm',
  'Dilator 10F',
  'Dilator 12F',
  'Dilator 18F',
  '5 ml Syringe',
  'Injection stopper - HARSORIYA',
  'Silicon tubing',
  'Small Drape',
  'Big Drape',
  '10 ml Syringe - White',
  'Trocar Sheath',
  'Scalpel',
  'Soft Swab',
];

const CVC_KIT_RAW_MATERIALS = [
  'Single/Double/Triple Lumen Tubing',
  'Extension Line',
  'Slide clamp',
  'Catheter clamp White/blue',
  'Female connector',
  'Guide wire 0.032 x 45 cm J Tip',
  'Thumb scalpel #11 blue color',
  'Introducer needle 18G x 7 cm',
  'Dilator 08F for CVC kit',
  '5 ml Syringe with 22G x 1 inch needle',
  'Injection stopper - HARSORIYA',
  'Drap',
];

/**
 * Product-wise controlled BMR definitions transcribed from the Suretech
 * BMR examples. The existing Introducer Needle (SU/BMR/026) is intentionally
 * not in this list: it is user-owned in production and must not be reseeded.
 */
export const PRODUCT_BMR_SPECS: ProductBmrSpec[] = [
  {
    key: 'angio_kit',
    templateName: 'Angio Kit (Screw Type)',
    productName: 'ANGIO KIT (SCREW TYPE)',
    catalogueNo: 'ANGIO-SCREW-001',
    size: 'Screw Type',
    docId: 'SU/BMR/001',
    effectiveDate: '2023-07-01',
    defaultBatchSize: 10,
    rawMaterials: ['Torque Device', 'Y-Connector', 'Insertion Tool'],
    rmQcChecks: [
      'Hub checking of insertion tool',
      'Passing of guide wire 0.025mm in insertion tool',
      'Checking O.D of insertion tool',
      'Checking of collet (open)',
    ],
    manufacturingSteps: [
      'Assembly of torque device and its tightening',
      'Clean the device by using 70% IPA solution',
    ],
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'y_connector',
    templateName: 'Y Connector (Push Click)',
    productName: 'Y CONNECTOR (PUSH CLICK)',
    catalogueNo: 'YC-PC-001',
    size: 'Push Click',
    docId: 'SU/BMR/001',
    effectiveDate: '2023-07-01',
    defaultBatchSize: 10,
    rawMaterials: ['Torque Device', 'Y-Connector', 'Insertion Tool'],
    rmQcChecks: [
      'Hub checking of insertion tool',
      'Passing of guide wire 0.025mm in insertion tool',
      'Checking O.D of insertion tool',
      'Checking of collet (open)',
    ],
    manufacturingSteps: [
      'Assembly of torque device and its tightening',
      'Clean the device by using 70% IPA solution',
    ],
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'aspiration_needle_ecogenic',
    templateName: 'Aspiration Needle with Ecogenic Tip',
    productName: 'ASPIRATION NEEDLE WITH ECOGENIC TIP',
    catalogueNo: 'ASP-ECO-003',
    size: 'Ecogenic Tip',
    docId: 'SU/BMR/003',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 50,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: ['Hub checking', 'Bevel Checking', 'O.D. Checking', 'Length Checking'],
    manufacturingSteps: ['The Aspiration Needle is Ready.'],
    ipqcChecks: ['Visual Inspection of Needles For burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'aspiration_catheter',
    templateName: 'Aspiration Catheter',
    productName: 'ASPIRATION CATHETER',
    catalogueNo: 'ASP-CATH-002',
    docId: 'SU/BMR/002',
    issueNo: '02',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 25,
    rawMaterials: ['P.U.'],
    rmQcChecks: ['Checking of Aspiration Catheter'],
    manufacturingSteps: ['The Aspiration Catheter is made ready'],
    ipqcChecks: ['Visual Inspection of Aspiration catheter free from Burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'bone_marrow_aspiration',
    templateName: 'Bone Marrow Aspiration Needle',
    productName: 'BONE MARROW ASPIRATION NEEDLE',
    catalogueNo: 'BM-ASP-007',
    size: '1G x 6 Inch',
    docId: 'SU/BMR/007',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 10,
    rawMaterials: ['S.S.', 'ABS'],
    rmQcChecks: [
      'Hub checking',
      'Bevel checking',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The Bone marrow aspiration needle is Ready.'],
    ipqcChecks: ['The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'bmb2',
    templateName: 'Bone Marrow Biopsy Needle (BMB2)',
    productName: 'BONE MARROW BIOPSY NEEDLE (BMB2)',
    catalogueNo: 'BMB2-08/10',
    size: '08 x 10',
    docId: 'SU/BMR/008',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'ABS'],
    rmQcChecks: [
      'Hub checking',
      'Bevel checking',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The BONE MARROW BIOPSY NEEDLE is Ready.'],
    ipqcChecks: ['The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'bmbj',
    templateName: 'Bone Marrow Biopsy Needle (BMBJ)',
    productName: 'BONE MARROW BIOPSY NEEDLE (BMBJ)',
    catalogueNo: 'BMBJ13/10',
    size: 'J 13 x 10',
    docId: 'SU/BMR/008',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'ABS'],
    rmQcChecks: [
      'Hub checking',
      'Bevel checking',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The BONE MARROW BIOPSY NEEDLE is Ready.'],
    ipqcChecks: ['The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'breast_localisation',
    templateName: 'Breast Localisation Needle',
    productName: 'BREAST LOCALISATION NEEDLE',
    catalogueNo: 'BLN-005',
    docId: 'SU/BMR/005',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: [
      'Hub checking',
      'Bevel Checking',
      'O.D. Checking',
      'Length Checking',
      'Hookwire checking',
    ],
    manufacturingSteps: ['Insert hook wire in the B.L. needle', 'The B.L. Needle is Ready.'],
    ipqcChecks: ['Visual Inspection of Needles For burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'cvc_kit',
    templateName: 'CVC Catheter Kit',
    productName: 'CVC CATHETER KIT',
    catalogueNo: 'CVC-KIT-051',
    size: 'Single/Double/Triple Lumen',
    docId: 'SU/BMR/051',
    effectiveDate: '2022-07-01',
    defaultBatchSize: 30,
    rawMaterials: CVC_KIT_RAW_MATERIALS,
    rmQcChecks: [
      'Checking of Single/Double/Triple lumen tubing',
      'Checking of clamp and female connector',
      'Checking of guide wire 0.032 x 45 cm J Tip',
    ],
    manufacturingSteps: [
      'Single/Double/Triple Lumen tubing and Extension Line insert Molding',
      'Then Insert Slide clamp',
      'Clean the device by using water and 30% IPA solution',
      'Make set of CVC dialysis Kit',
      'Sealing Of tray by Blister Sealing Machine',
    ],
    ipqcChecks: [
      'Checking Of Guide Wire Size 0.035 passing in Single/Double/Triple lumen Catheter',
      'Visual Inspection of Unfinished product For dust and foreign particle',
    ],
    sealingModes: [BLISTER_105_028],
    packingType: 'blisterTray',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'dj_stent',
    templateName: 'Double J Stent',
    productName: 'DOUBLE J. STENT',
    catalogueNo: 'DJ-STENT-011',
    docId: 'SU/BMR/011',
    effectiveDate: '2024-12-10',
    companyName: 'SURETECH MEDICAL PVT. LTD.',
    defaultBatchSize: 50,
    rawMaterials: ['P.U. Stent', 'Pusher'],
    rmQcChecks: ['P.U. Stent I.D. & O.D. Checking', 'Pusher I.D. & O.D. Checking'],
    manufacturingSteps: [
      'P.U. Stent Cutting',
      'Tapering of Stent',
      'Place DJ in die',
      'Place Die in Hot forming for 2 min',
      'Wait for cooling 2 min 30 sec',
      'Remove DJ from Die and place in the rack',
      'To check the DJ, Stylet Pass through it and kept for 1 day',
      'Marking on the stent',
      'Punching on the Stent',
      'Open end / Close end',
      'Finishing',
    ],
    ipqcChecks: ['Visual Inspection of D.J. Stent for dust/foreign particles'],
    sealingModes: [PAPER_200_009, TYVEK_150_009],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/007',
    betSop: 'NA',
  },
  {
    key: 'epidural_cath_set',
    templateName: 'Epidural Catheter Set',
    productName: 'EPIDURAL CATHETER SET',
    catalogueNo: 'EPI-SET-053',
    docId: 'SU/BMR/053',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 10,
    rawMaterials: ['Catheter Tubing', 'Guidewire', 'Syringe', 'Epidural Needle'],
    rmQcChecks: [
      'Checking of catheter tubing',
      'Checking of guidewire',
      'Checking of syringe',
      'Checking of epidural needle',
    ],
    manufacturingSteps: [
      'Catheter tubing insert Molding',
      'Tubing Cutting And Attachment',
      'Then insert a clamp',
      'Attach Connector and Cap',
    ],
    ipqcChecks: [
      'Checking Of Guide Wire passing through Catheter',
      'Visual Inspection of Unfinished product For dust and foreign particle',
    ],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'epidural_needle_ecogenic',
    templateName: 'Epidural Needle with Ecogenic Tip',
    productName: 'EPIDURAL NEEDLE WITH ECOGENIC TIP',
    catalogueNo: '981809',
    size: '18G x 90 mm',
    docId: 'SU/BMR/013',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: ['Hub checking', 'Bevel Checking', 'O.D. Checking', 'Length Checking'],
    manufacturingSteps: ['The Epidural Needle with Ecogenic Tip is Ready.'],
    ipqcChecks: ['Visual Inspection of Needles For burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'hemodialysis_kit',
    templateName: 'Hemodialysis Catheter Kit',
    productName: 'HEMODIALYSIS CATHETER KIT',
    catalogueNo: '82012130-CTK',
    size: '2 Lumen 12F',
    docId: 'SU/BMR/019',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 10,
    rawMaterials: [
      'Silicon Tubing',
      'Clamp - Blue & Red',
      'Female Connector - Blue & Red',
      '12F Double / Triple Lumen Tubing',
      'Slide clamp',
      'Double/Triple Lumen Tubing and PC Connector',
      'Guide Wire 0.035 x 70 cm J Tip',
      'Introducer Needle 18G x 7 cm',
      'Dilators',
      'Syringe',
      'Drap',
      'Injection Stopper',
    ],
    rmQcChecks: [
      'Checking of silicon tubing',
      'Checking of double/triple lumen tubing',
      'Checking of clamp and female connector',
    ],
    manufacturingSteps: [
      'Double/Triple Lumen tubing and PC connector insert Molding',
      'Silicon Tubing Cutting And Attachment',
      'Then insert a clamp',
      'Attach Connector and Cap and check guide wire passage',
      'Make set of Hemodialysis Catheter Kit',
      'Sealing of tray by Blister Sealing Machine',
    ],
    ipqcChecks: [
      'Checking of Guide Wire passing in Hemodialysis Catheter',
      'Visual Inspection of Unfinished product for dust and foreign particle',
    ],
    sealingModes: [BLISTER_105_028],
    packingType: 'blisterTray',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'hp_injector_line',
    templateName: 'High Pressure Injector Line',
    productName: 'HIGH PRESSURE INJECTOR LINE',
    catalogueNo: 'HP-LINE-023',
    docId: 'SU/BMR/023',
    effectiveDate: '2019-07-01',
    defaultBatchSize: 10,
    rawMaterials: ['High Pressure Braided Tube', 'Female Connector', 'Male Connector'],
    rmQcChecks: [
      'Checking of High Pressure Braided Tube',
      'Visual Inspection of female connector and male connector',
    ],
    manufacturingSteps: [
      'High Pressure Tube cutting',
      'Attach male connector on one side',
      'Then Attach female connector to extreme end',
      'Then dry for 1 day',
    ],
    ipqcChecks: [
      'Leakage checking of male connector & Female connector',
      'Visual Inspection of Unfinished product For dust and foreign particle',
    ],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'hp_stop_cock',
    templateName: 'High Pressure Stop Cock',
    productName: 'HIGH PRESSURE STOP COCK',
    catalogueNo: 'HP-STOP-054',
    docId: 'SU/BMR/054',
    effectiveDate: '2024-07-01',
    companyName: 'SURETECH MEDICAL PVT. LTD.',
    defaultBatchSize: 100,
    rawMaterials: ['Male Luer Connector', 'Female Luer Connector'],
    rmQcChecks: ['Checking of male and female luer connector'],
    manufacturingSteps: ['The High Pressure Stop Cock is Ready.'],
    ipqcChecks: ['Visual Inspection for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_009, TYVEK_150_009],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/007',
  },
  {
    key: 'hydrophilic_guidewire',
    templateName: 'Hydrophilic Guide Wire',
    productName: 'HYDROPHILIC GUIDE WIRE',
    catalogueNo: 'HYDRO-GW-034',
    docId: 'SU/BMR/034',
    effectiveDate: '2024-07-01',
    companyName: 'SURETECH MEDICAL PVT. LTD.',
    defaultBatchSize: 250,
    rawMaterials: ['Guide wire', 'HDPE Tubing', 'Cavity', 'Nossel / Advancer'],
    rmQcChecks: [
      'Checking of Guide Wire',
      'Checking of HDPE Tubing',
      'Checking of Cavity',
      'Checking of Nossel / Advancer',
    ],
    manufacturingSteps: GUIDEWIRE_STEPS,
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_009, TYVEK_150_009],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/007',
  },
  {
    key: 'inflation_device',
    templateName: 'Inflation Device',
    productName: 'INFLATION DEVICE',
    catalogueNo: 'INF-MED',
    docId: 'SU/BMR/024',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 60,
    rawMaterials: ['Inflation Device'],
    rmQcChecks: ['Checking of Inflation Device'],
    manufacturingSteps: ['The Inflation Device is Ready.'],
    ipqcChecks: ['Visual Inspection of Inflation Device for dust and foreign particles'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'initial_puncture_needle',
    templateName: 'Initial Puncture Needle',
    productName: 'INITIAL PUNCTURE NEEDLE',
    catalogueNo: 'IPN-025',
    size: '2 Part',
    docId: 'SU/BMR/025',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 50,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: ['Hub checking', 'Bevel Checking', 'O.D. Checking', 'Length Checking'],
    manufacturingSteps: ['The Initial Puncture Needle is Ready.'],
    ipqcChecks: ['Visual Inspection of Needles for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'introducer_sheath',
    templateName: 'Introducer Sheath',
    productName: 'INTRODUCER SHEATH',
    catalogueNo: 'INT-SHEATH-027',
    docId: 'SU/BMR/027',
    effectiveDate: '2019-07-01',
    defaultBatchSize: 100,
    rawMaterials: [
      'Introducer Sheath',
      'Dilator',
      'Guide wire',
      'Introducer Needle',
      'Scalpel blade',
      'Syringe',
      'Plastic plate',
    ],
    rmQcChecks: ['Checking of Introducer Sheath kit components'],
    manufacturingSteps: [
      'Make set of Introducer Sheath Kit',
      'Sealing of tray by Blister Sealing Machine',
    ],
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [BLISTER_95_028],
    packingType: 'blisterTray',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'perm_cath_kit',
    templateName: 'Perm Cath Kit',
    productName: 'PERM CATH KIT',
    catalogueNo: 'PCK-001',
    docId: 'SU/BMR/019',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 10,
    rawMaterials: PERM_CATH_RAW_MATERIALS,
    rmQcChecks: [
      'Checking of silicon tubing',
      'Checking of Purm Catheter',
      'Checking of clamp and female connector',
    ],
    manufacturingSteps: [
      'Attach Stopper',
      'Clean the device by using water and IPA 25% V/V solution',
      'Make set of Purm Catheter Kit',
      'Sealing of tray by Blister Sealing Machine',
    ],
    ipqcChecks: [
      'Checking of Guide Wire passing in Purm Catheter',
      'Visual Inspection of Unfinished product for dust and foreign particle',
    ],
    sealingModes: [BLISTER_105_028],
    packingType: 'blisterTray',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'malecoat_catheter',
    templateName: 'Malecoat Catheter',
    productName: 'MALECOAT CATHETER',
    catalogueNo: 'MC-001',
    docId: 'SU/BMR/028',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 24,
    rawMaterials: ['P.U.'],
    rmQcChecks: ['Checking of Malecoat Catheter'],
    manufacturingSteps: ['The Malecoat catheter is Ready'],
    ipqcChecks: ['Checking Max. Pressure'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'manifold',
    templateName: 'Manifold (3 Port Right Off)',
    productName: 'MANIFOLD (3 PORT RIGHT OFF)',
    catalogueNo: '6332',
    docId: 'SU/BMR/029',
    effectiveDate: '2019-07-01',
    defaultBatchSize: 150,
    rawMaterials: ['Manifold 2/3 port base', 'Manifold handle', 'Manifold rotator', 'O-ring'],
    rmQcChecks: ['Rotator Checking', 'Guide wire Passing', 'Base'],
    manufacturingSteps: [
      'Rotator attached to base with the help of O-ring deep in to silicon',
      'Then handle deep in to silicon attached to the base and fix with Manifold assembly machine',
      'Checking for leakage',
    ],
    ipqcChecks: [
      'Guide wire Passing',
      'Leakage checking',
      'Visual Inspection of unfinished product for dust/foreign particles',
    ],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'pcn_catheter',
    templateName: 'PCN Catheter with Needle',
    productName: 'PCN CATHETER WITH NEEDLE',
    catalogueNo: '73121422',
    size: '10F x 22 cm',
    docId: 'SU/BMR/031',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'P.U.'],
    rmQcChecks: ['Checking of PCN Catheter with Needle'],
    manufacturingSteps: ['The PCN Catheter is Ready.'],
    ipqcChecks: ['Visual Inspection of PCN Catheter for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'radial_puncture_sheath',
    templateName: 'Radial Puncture Sheath',
    productName: 'RADIAL PUNCTURE SHEATH',
    catalogueNo: 'RPS-2035',
    docId: 'SU/BMR/038',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 600,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: ['Hub checking', 'Bevel Checking', 'O.D. Checking', 'Length Checking'],
    manufacturingSteps: ['The Radial Puncture Sheath is Ready.'],
    ipqcChecks: ['Visual Inspection of Sheath for burrs and Foreign Particles'],
    sealingModes: [PAPER_200_011],
    packingType: 'pouch',
    etoGrams: 210,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'rf_needle',
    templateName: 'Radio Frequency Needle',
    productName: 'RADIO FREQUENCY NEEDLE',
    catalogueNo: 'RFN-001',
    size: '22G x 10 cm',
    docId: 'SU/BMR/039',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 50,
    rawMaterials: ['S.S.', 'K RESIN', 'H.D.'],
    rmQcChecks: ['Hub checking', 'Bevel Checking', 'O.D. Checking', 'Length Checking'],
    manufacturingSteps: ['The Radio Frequency Needle is Ready.'],
    ipqcChecks: ['Visual Inspection of Needles for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'radial_compression_band',
    templateName: 'Radial Compression Band',
    productName: 'RADIAL COMPRESSION BAND',
    catalogueNo: 'RCB-001',
    docId: 'SU/BMR/022',
    effectiveDate: '2023-07-01',
    defaultBatchSize: 100,
    rawMaterials: ['S.S.', 'P.U.'],
    rmQcChecks: ['Knob forward-backward checking', 'Belt checking', 'Pressure pad checking'],
    manufacturingSteps: ['The Radial compression band is Ready.'],
    ipqcChecks: ['Visual Inspection of band for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'zebra_guidewire',
    templateName: 'Zebra Guide Wire',
    productName: 'ZEBRA GUIDE WIRE',
    catalogueNo: 'ZGW-001',
    docId: 'SU/BMR/048',
    effectiveDate: '2023-07-01',
    defaultBatchSize: 100,
    rawMaterials: ['Guide wire', 'HDPE Tubing', 'Cavity', 'Nossel / Advancer'],
    rmQcChecks: [
      'Checking of Guide Wire',
      'Checking of HDPE Tubing',
      'Checking of Cavity',
      'Checking of Nossel / Advancer',
    ],
    manufacturingSteps: GUIDEWIRE_STEPS,
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'single_lumen_catheter',
    templateName: 'Single Lumen Catheter',
    productName: 'SINGLE LUMEN CATHETER',
    catalogueNo: 'SLC-7F',
    size: '7F x 13.5 cm',
    docId: 'SU/BMR/042',
    effectiveDate: '2019-07-01',
    defaultBatchSize: 500,
    rawMaterials: ['Silicon Tubing', 'White clamp', 'Female connector', '7F Single Lumen Tubing'],
    rmQcChecks: [
      'Checking of silicon tubing',
      'Checking of single lumen tubing',
      'Checking of clamp and female connector',
      'Biopsy tubing',
    ],
    manufacturingSteps: [
      'Single Lumen tubing insert Molding',
      'Silicon Tubing Cutting and Attachment',
      'Then insert a clamp',
      'Attach Female Connector and Cap',
    ],
    ipqcChecks: [
      'Checking of Guide Wire Passing in Single Lumen Catheter',
      'Visual Inspection of Unfinished product for dust and foreign particle',
    ],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'needle_free_connector',
    templateName: 'Needle Free Connector',
    productName: 'NEEDLE FREE CONNECTOR',
    catalogueNo: 'COMP.NF.111',
    docId: 'SU/BMR/052',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 10,
    rawMaterials: ['Needle Free Connector Components'],
    rmQcChecks: [
      'Surface Finishing',
      'Functional Fitting',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The Needle free connector is made ready'],
    ipqcChecks: [
      'Visual Inspection of needle free connector/adaptor/valve is free from Burrs and Foreign Particles',
    ],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'transducer_protector',
    templateName: 'Transducer Protector',
    productName: 'TRANSDUCER PROTECTOR',
    catalogueNo: 'TP-001',
    docId: 'SU/BMR/045',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 500,
    rawMaterials: ['PC'],
    rmQcChecks: ['Checking Transducer protector'],
    manufacturingSteps: ['The Transducer Protector is Ready.'],
    ipqcChecks: ['Visual Inspection of protector for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'ureteric_catheter',
    templateName: 'Ureteric Catheter',
    productName: 'URETERIC CATHETER',
    catalogueNo: 'UC-9F-100',
    size: '9F x 100 cm',
    docId: 'SU/BMR/046',
    effectiveDate: '2021-11-27',
    defaultBatchSize: 100,
    rawMaterials: ['P.U.'],
    rmQcChecks: ['Checking of Ureteric Catheter'],
    manufacturingSteps: ['The Ureteral Catheter is Ready.'],
    ipqcChecks: ['Visual Inspection of Ureteric Catheter for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'ptmc_guidewire',
    templateName: 'PTMC Guide Wire',
    productName: 'PTMC GUIDE WIRE',
    catalogueNo: 'PTMC-GW-001',
    size: '0.025 x 180 cm',
    docId: 'SU/BMR/050',
    effectiveDate: '2021-07-01',
    defaultBatchSize: 100,
    rawMaterials: ['Guide wire', 'HDPE tubing', 'Cavity', 'Nossel / Advancer'],
    rmQcChecks: [
      'Checking of Guide Wire',
      'Checking of HDPE Tubing',
      'Checking of Cavity',
      'Checking of Nossel / Advancer',
    ],
    manufacturingSteps: GUIDEWIRE_STEPS,
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'ptfe_guidewire',
    templateName: 'PTFE Guide Wire',
    productName: 'PTFE GUIDE WIRE',
    catalogueNo: 'PTFE-GW-001',
    docId: 'SU/BMR/021',
    effectiveDate: '2024-12-10',
    companyName: 'SURETECH MEDICAL PVT. LTD.',
    defaultBatchSize: 500,
    rawMaterials: ['Guide wire', 'HDPE Tubing', 'Cavity', 'Nossel / Advancer'],
    rmQcChecks: [
      'Checking of Guide Wire',
      'Checking of HDPE Tubing',
      'Checking of Cavity',
      'Checking of Nossel / Advancer',
    ],
    manufacturingSteps: GUIDEWIRE_STEPS,
    ipqcChecks: ['Visual Inspection of unfinished product for dust/foreign particles'],
    sealingModes: [PAPER_200_009, TYVEK_150_009],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/007',
  },
  {
    key: 'spinal_needle',
    templateName: 'Spinal Needle',
    productName: 'SPINAL NEEDLE',
    catalogueNo: '962-389',
    size: '23G x 89 mm',
    docId: 'SU/BMR/051',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 10,
    rawMaterials: ['S.S.', 'K RESIN'],
    rmQcChecks: [
      'Hub checking',
      'Cannula checking',
      'Guide Wire passing',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The Spinal needle is Ready.'],
    ipqcChecks: ['The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'stop_cock',
    templateName: 'Stop Cock (2 Way)',
    productName: 'STOP COCK (2 WAY)',
    catalogueNo: '2-WAY',
    size: '2 Way',
    docId: 'SU/BMR/054',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 500,
    rawMaterials: ['Male luer connector', 'Female luer connector'],
    rmQcChecks: ['Checking of male and female luer connector'],
    manufacturingSteps: ['The stop cock is Ready.'],
    ipqcChecks: ['Visual Inspection for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'lor_syringe',
    templateName: 'LOR Syringe',
    productName: 'LOR SYRINGE',
    catalogueNo: 'LOR-10ML',
    size: '10 ml',
    docId: 'SU/BMR/058',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 50,
    rawMaterials: ['Powder-ABS'],
    rmQcChecks: ['Checking of syringe'],
    manufacturingSteps: ['The LOR Syringe is Ready.'],
    ipqcChecks: ['Visual Inspection of LOR Syringe for burrs and Foreign Particles.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
  {
    key: 'nerve_block_needle',
    templateName: 'Nerve Block Needle',
    productName: 'NERVE BLOCK NEEDLE',
    catalogueNo: '9392100-NBN',
    size: '22G x 10 cm',
    docId: 'SU/BMR/057',
    effectiveDate: '2023-04-01',
    defaultBatchSize: 10,
    rawMaterials: ['S.S.', 'K RESIN'],
    rmQcChecks: [
      'Hub checking',
      'Cannula checking',
      'Guide Wire passing',
      'Visual Inspection: For Dust, Burrs and Foreign Particles',
    ],
    manufacturingSteps: ['The nerve block needle is Ready.'],
    ipqcChecks: ['The Needles are checked Free from Dust, Burrs and Foreign Particle.'],
    sealingModes: [PAPER_200_011, TYVEK_150_011],
    packingType: 'pouch',
    etoGrams: 40,
    etoSop: 'SOP/MF/008',
  },
];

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
    repeatable?: boolean;
    showRowNumbers?: boolean;
  },
): El {
  const srCol = cols.find((c) => c[0] === 'sr_no');
  const rowNumberWidth = srCol ? srCol[2] : 6;
  const rowNumberFormat = srCol && String(srCol[5] ?? '').includes('.') ? 'paddedDot' : 'paddedDot';
  const dataCols = cols.filter((c) => c[0] !== 'sr_no');
  const columns = dataCols.map(
    ([key, label, width, type = 'text', align = 'left', defaultValue = '', required = false]) => ({
      id: `${id}__${key}`,
      key,
      label,
      type,
      width,
      align,
      binding: '',
      options: type === 'dropdown' ? ['Pass', 'Fail'] : [],
      formula: '',
      required,
      defaultValue,
    }),
  );
  return el(id, 'table', {
    tableKind: 'custom',
    title: opts.title ?? '',
    columns,
    dataSource: 'manual',
    rows: opts.rows,
    repeatable: opts.repeatable !== false,
    showRowNumbers: opts.showRowNumbers !== false,
    ...(opts.showRowNumbers !== false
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

function lineClearanceBlock(
  prefix: string,
  roles: { checked: string; verified: string },
): El {
  return columnsEl(`${prefix}_clearance`, [50, 50], 10, 4, [
    {
      key: 'checked',
      elements: [signatureEl(`${prefix}_checked_sig`, 'Checked by', {}, roles.checked)],
    },
    {
      key: 'verified',
      elements: [signatureEl(`${prefix}_verified_sig`, 'Verified by', {}, roles.verified)],
    },
  ]);
}

function roleDef(id: string, label: string, users: Record<string, string>) {
  return { id, label, userId: users[id] ?? '' };
}

function roleSection(
  id: string,
  title: string,
  elements: El[],
  roleDefs: Array<{ id: string; label: string }>,
  users: Record<string, string>,
  extra: Record<string, any> = {},
) {
  const signRoles = roleDefs.map((r) => roleDef(r.id, r.label, users));
  const signatureMode =
    signRoles.length === 1 && signRoles[0].id === 'DONE_BY'
      ? 'DONE_BY'
      : signRoles.length === 1 && signRoles[0].id === 'CHECKED_BY'
        ? 'CHECKED_BY'
        : 'BOTH';
  return {
    id,
    key: id.toUpperCase(),
    title,
    signatureMode,
    signRoles,
    doneByUserId: users.DONE_BY ?? '',
    checkedByUserId: users.CHECKED_BY ?? '',
    hidden: false,
    pageBreakBefore: false,
    instructions: '',
    background: '',
    padding: 0,
    elements,
    ...extra,
  };
}

function sealInstructionLines(modes: SealMode[]): string[] {
  const lines = modes.map((m) => {
    const surface =
      m.mode === 'paper' ? 'Paper Pouch' : m.mode === 'tyvek' ? 'Tyvek Pouch' : 'Blister Tray';
    return `At ${m.temperatureC}°C For ${surface}, Operation done As Per {data_sop}`;
  });
  lines.push('Ensure removal of previous lot material before start of sealing process for the next lot');
  return lines;
}

function labelDataUri(key: string): string {
  const file = path.join(LABEL_ROOT, `${key}.png`);
  if (!fs.existsSync(file)) return '';
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
}

function buildProductBmrDocument(spec: ProductBmrSpec, users: Record<string, string>): Record<string, any> {
  const qcChecks = spec.rmQcChecks.length > 0 ? spec.rmQcChecks : ['Checking of raw material'];
  const ipqcChecks = spec.ipqcChecks.length > 0 ? spec.ipqcChecks : ['Visual Inspection of finished product'];
  const pouchLabel = spec.packingType === 'blisterTray' ? 'Blister Tray' : 'Pouch';
  const labelSrc = labelDataUri(spec.key);

  const batchDetails = roleSection(
    'sec_batch_details',
    'Batch Details',
    [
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
    ],
    [{ id: 'CHECKED_BY', label: 'Checked By' }],
    users,
  );

  const rawMaterialQc = roleSection(
    'sec_quality_checking_raw_material',
    'QUALITY CHECKING OF RAW MATERIAL',
    [
      headingLine('qc_instr_heading', 'GENERAL INSTRUCTION FOR QUALITY CHECKING', { align: 'center' }),
      numberedList('qc_instr_list', [
        'Check quality of each material as per approved specification for the respective material.',
        'Material which is approved to be used for manufacturing.',
        'Rejected material should be kept separate with appropriate status labeling',
      ]),
      tableEl(
        'qc_table',
        [
          ['process', 'PROCESS', 27, 'text', 'left', qcChecks.join('\n'), true],
          ['done_on', 'DONE ON', 10, 'date', 'center', '', true],
          ['start_time', 'START TIME', 10, 'time', 'center', '', true],
          ['end_time', 'END TIME', 10, 'time', 'center', '', true],
          ['observation', 'OBSERVATION / NOTE', 15, 'dropdown', 'left', '', true],
          ['done_by', 'DONE BY', 11, 'signature', 'left', '', true],
          ['checked_by', 'CHECKED BY', 11, 'signature', 'left', '', true],
        ],
        {
          rows: qcChecks.length,
          rowsFromColumn: 'process',
          lockRows: true,
          minRowHeight: 30,
        },
      ),
      el('qc_material_image', 'image', {
        label: 'Raw Material Quality Verification Image',
        caption: 'Upload raw material verification / label photograph',
        src: '',
        width: 60,
        align: 'center',
        required: true,
      }),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const rawMaterialConsumption = roleSection(
    'sec_raw_material_consumption',
    'RAW MATERIAL CONSUMPTION RECORD',
    [
      headingLine('rmc_instr_heading', 'GENERAL INSTRUCTION FOR ISSUE OF RAW MATERIAL'),
      numberedList('rmc_instr_list', [
        'Please ensure that the area is clean and dust free.',
        'No previous batch material lying in the area',
        'Issue material on the basis of First In First out (FIFO system)',
      ]),
      tableEl(
        'rmc_table',
        [
          ['raw_material_name', 'RAW MATERIAL NAME', 21, 'text', 'left', spec.rawMaterials.join('\n'), true],
          ['batch_no', 'BATCH NO', 10, 'text', 'left', '', true],
          ['quality_checked_on', 'QUALITY CHECKED ON', 12, 'date', 'center', '', true],
          ['quantity_issued', 'QUANTITY ISSUED', 13, 'number', 'left', '', true],
          ['req_slip_no', 'REQ. SLIP NO', 10, 'text', 'left', '', false],
          ['issued_by', 'ISSUED BY', 14, 'signature', 'left', '', false],
          ['checked_by', 'CHECKED BY', 14, 'signature', 'left', '', false],
        ],
        {
          rows: spec.rawMaterials.length,
          rowsFromColumn: 'raw_material_name',
          repeatable: false,
          minRowHeight: 36,
        },
      ),
    ],
    [
      { id: 'ISSUED_BY', label: 'Issued By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const manufacturing = roleSection(
    'sec_manufacturing_process',
    'MANUFACTURING PROCESS:',
    [
      headingLine('mfg_instr_heading', 'GENERAL INSTRUCTION FOR MANUFACTURING PROCESS'),
      numberedList('mfg_instr_list', [
        'Ensure removal of previous lot material before start of manufacturing process for the next lot.',
        'Ensure that manufacturing area is cleaned as specified in the SOP',
        'Ensure that equipment and machines are clean.',
        'Ensure that the required materials for manufacturing are issued.',
        'Use personnel protective wear like hand gloves, nose mask before the start of the manufacturing process.',
        'Ensure that AHU of the manufacturing area is ON.',
        'Take line clearance as specified in SOP before starting the manufacturing activity',
      ]),
      headingLine(
        'mfg_clearance_heading',
        'RECORD FOR AREA/EQUIPMENT LINE CLEARANCE FOR MANUFACTURING PROCESS',
      ),
      lineClearanceBlock('mfg', { checked: 'CHECKED_BY', verified: 'VERIFIED_BY' }),
      tableEl(
        'mfg_table',
        [
          ['process', 'PROCESS', 55, 'text', 'left', spec.manufacturingSteps.join('\n'), false],
          ['done_on', 'DONE ON', 10, 'date', 'center'],
          ['start_time', 'START TIME', 10, 'time', 'center'],
          ['end_time', 'END TIME', 9, 'time', 'center'],
          ['done_by', 'DONE BY', 10, 'text', 'left'],
        ],
        {
          rows: spec.manufacturingSteps.length,
          rowsFromColumn: 'process',
          lockRows: true,
          minRowHeight: 28,
        },
      ),
      fieldEl('mfg_total_manufactured', 'text', 'Total quantity manufactured'),
      fieldEl('mfg_total_rejected', 'text', 'Total quantity rejected during manufacturing process.'),
      signatureEl('mfg_verified_by', 'Verified by', {}, 'VERIFIED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
      { id: 'VERIFIED_BY', label: 'Verified By' },
    ],
    users,
  );

  const inprocess = roleSection(
    'sec_inprocess_quality_checking',
    'INPROCESS QUALITY CHECKING:',
    [
      tableEl(
        'ipqc_table',
        [
          ['process', 'PROCESS', 60, 'text', 'left', ipqcChecks.join('\n'), true],
          ['done_on', 'DONE ON', 12, 'date', 'center', '', true],
          ['observation', 'OBSERVATION / NOTE', 14, 'text', 'left', '', true],
          ['done_by', 'DONE BY', 14, 'signature', 'left', '', true],
        ],
        {
          rows: ipqcChecks.length,
          rowsFromColumn: 'process',
          lockRows: true,
          minRowHeight: 28,
        },
      ),
      fieldEl('ipqc_total_inspected', 'text', 'Total quantity inspected'),
      fieldEl('ipqc_total_rejected', 'text', 'Total quantity rejected during quality checking process.'),
      fieldEl('ipqc_total_good', 'text', 'Total good quantity'),
      signatureEl('ipqc_verified_by', 'Verified by', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const packing = roleSection(
    'sec_packing_record',
    'PACKING RECORD',
    [
      headingLine('pack_instr_heading', 'GENERAL INSTRUCTIONS FOR PACKING PROCESS'),
      numberedList('pack_instr_list', [
        'Follow the packing procedure as specified in the SOP.',
        'Ensure removal of previous lot material before start of packing process for the next lot',
        'Take line clearance before starting any new packing operation and carry out in process checks during packing process.',
        'Ensure that the area for packing is clean. As specified in the SOP.',
        'Ensure that the equipment required for packing process is clean.',
        'Use personnel protective wear like hand gloves, nose mask before the start of packing process.',
        'Ensure that AHU of the packing area is ON',
      ]),
      headingLine('pack_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR PACKING PROCESS'),
      lineClearanceBlock('pack', { checked: 'DONE_BY', verified: 'CHECKED_BY' }),
      tableEl(
        'pack_table',
        [
          ['date_of_packing', 'Date of packing', 12, 'date'],
          ['quantity_of_pouch_taken', `Quantity Of ${pouchLabel} Taken`, 18, 'text'],
          ['quantity_of_device_packed', 'Quantity Of Device Packed', 18, 'text'],
          ['no_of_pouches_damaged', `No. Of ${pouchLabel} Damaged`, 18, 'text'],
          ['done_by', 'Done by', 16, 'text'],
          ['checked_by', 'Checked by', 16, 'text'],
        ],
        { rows: 1, lockRows: false, minRowHeight: 28 },
      ),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const sealing = roleSection(
    'sec_sealing_record',
    'SEALING RECORD',
    [
      headingLine('seal_instr_heading', 'GENERAL INSTRUCTIONS FOR SEALING PROCESS'),
      numberedList('seal_instr_list', sealInstructionLines(spec.sealingModes)),
      headingLine('seal_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR SEALING PROCESS'),
      lineClearanceBlock('seal', { checked: 'CHECKED_BY', verified: 'VERIFIED_BY' }),
      tableEl(
        'seal_table',
        [
          ['date_of_sealing', 'Date of sealing', 12, 'date'],
          ['quantity_of_devices_sealed', 'Quantity Of Devises Sealed', 18, 'number'],
          ['total_damages', 'Total Damages In The Process', 18, 'text'],
          ['done_by', 'Done by', 16, 'signature'],
          ['checked_by', 'Checked by', 16, 'signature'],
        ],
        { rows: 1, lockRows: false, minRowHeight: 28 },
      ),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
      { id: 'VERIFIED_BY', label: 'Verified By' },
    ],
    users,
  );

  const visual = roleSection(
    'sec_visual_inspection',
    'VISUAL INSPECTION FOR DUST/FOREIGN PARTICLES',
    [
      numberedList('vis_instr_list', [
        'Carry out visual inspection process as specified in the SOP.',
        'Ensure removal of previous lot material before start of visual inspection process for the next lot',
      ]),
      headingLine('vis_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR VISUAL INSPECTION PROCESS'),
      lineClearanceBlock('vis', { checked: 'DONE_BY', verified: 'CHECKED_BY' }),
      tableEl(
        'vis_table',
        [
          ['date_of_visual_inspection', 'Date of visual inspection', 12, 'date'],
          ['total_units_checked', 'Total number of units checked', 22, 'text'],
          ['units_with_white_particles', 'Number of units with white particles found', 22, 'text'],
          ['total_good_units', 'Total number of good units found', 22, 'text'],
          ['done_by', 'Done by', 15, 'text'],
          ['checked_by', 'Checked by', 15, 'text'],
        ],
        { rows: 1, lockRows: false, minRowHeight: 28 },
      ),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const sterilization = roleSection(
    'sec_sterilization_record',
    'STERILIZATION RECORD',
    [
      headingLine('ster_instr_heading', 'GENERAL INSTRUCTIONS FOR STERILIZATION PROCESS'),
      numberedList('ster_instr_list', [
        'Carry out sterilization process as specified in the SOP.',
        'Ensure removal of previous lot material from the sterilizer before start of sterilization of the next lot.',
        'verify the certificate of analysis of ETO cartridge',
      ]),
      headingLine('ster_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR THE ETO STERILIZER'),
      lineClearanceBlock('ster', { checked: 'CHECKED_BY', verified: 'VERIFIED_BY' }),
      paragraph('ster_params_note', 'ETO sterilization process parameters'),
      headingLine('ster_eto_heading', 'ETO STERILIZATION AT 55°C, for 4hrs', { underline: false }),
      paragraph('ster_eto_cartridge', `${spec.etoGrams}gm ETO gas cartridge used per lot`),
      paragraph('ster_eto_operation', 'OPERATION OF ETO MACHINE AS PER {data_sop}'),
      tableEl(
        'ster_eto_table',
        [
          ['date', 'DATE', 14, 'date'],
          ['quantity', 'QUANTITY', 14, 'text'],
          ['start_time', 'START TIME', 14, 'time'],
          ['end_time', 'END TIME', 14, 'time'],
          ['operator', 'OPERATOR', 22, 'text'],
          ['checked_by', 'CHECKED BY', 22, 'text'],
        ],
        { rows: 1, lockRows: false, showRowNumbers: false, minRowHeight: 24 },
      ),
      headingLine('ster_cart_heading', 'ETO CARTRIDGE DETAILS'),
      tableEl(
        'ster_cart_table',
        [
          ['batch_no', 'BATCH NO', 34, 'text'],
          ['received_on', 'RECEIVED ON', 33, 'date'],
          ['expiry_date', 'EXPIRY DATE', 33, 'date'],
        ],
        { rows: 1, lockRows: false, showRowNumbers: false, minRowHeight: 24 },
      ),
    ],
    [
      { id: 'CHECKED_BY', label: 'Checked By' },
      { id: 'VERIFIED_BY', label: 'Verified By' },
    ],
    users,
  );

  const labelling = roleSection(
    'sec_batch_labelling_record',
    'BATCH LABELLING RECORD',
    [
      headingLine('lab_instr_heading', 'GENERAL INSTRUCTIONS FOR LABELLING PROCESS'),
      numberedList('lab_instr_list', [
        'Carry out labeling process as specified in the SOP.',
        'Ensure removal of previous lot material from the labeling area before start of labeling of the next lot.',
        'Verify the correct labels and its required quantity is received.',
      ]),
      headingLine('lab_clearance_heading', 'RECORD FOR LINE CLEARANCE FOR THE LABELLING PROCESS'),
      lineClearanceBlock('lab', { checked: 'DONE_BY', verified: 'CHECKED_BY' }),
      headingLine('lab_activity_heading', 'RECORD OF LABELLING ACTIVITY'),
      fieldEl('lab_labels_printed_by', 'text', 'LABELS PRINTED BY'),
      fieldEl('lab_done_on', 'date', 'DONE ON'),
      signatureEl('lab_checked_by', 'Checked by', {}, 'CHECKED_BY'),
      fieldEl('lab_no_labels_destroyed', 'text', 'NO. OF LABELS DESTROYED'),
      signatureEl('lab_verified_by', 'Verified by', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'CHECKED_BY', label: 'Checked By' },
      { id: 'VERIFIED_BY', label: 'Verified By' },
    ],
    users,
  );

  const sterilityTest = roleSection(
    'sec_sterility_test_record',
    'STERILITY TEST RECORD',
    [
      paragraph('st_sop', 'AS PER SOP NO. {data_sop}'),
      fieldEl('st_done_on', 'date', 'DONE ON'),
      fieldEl('st_result', 'text', 'RESULT'),
      fieldEl('st_sample_quantity', 'text', 'SAMPLE QUANTITY'),
      fieldEl('st_report_no', 'text', 'REPORT NO'),
      signatureEl('st_checked_by', 'CHECKED BY', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const betTest = roleSection(
    'sec_bet_test_record',
    'BET TEST RECORD',
    [
      paragraph('bet_sop', 'AS PER SOP NO.- {data_sop}'),
      fieldEl('bet_done_on', 'date', 'DONE ON'),
      fieldEl('bet_result', 'text', 'RESULT'),
      fieldEl('bet_sample_quantity', 'text', 'SAMPLE QUANTITY'),
      fieldEl('bet_report_no', 'text', 'REPORT NO'),
      signatureEl('bet_checked_by', 'CHECKED BY', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const controlSample = roleSection(
    'sec_control_sample_record',
    'CONTROL SAMPLE RECORD',
    [
      signatureEl('cs_done_by', 'DONE BY', {}, 'DONE_BY'),
      fieldEl('cs_sample_quantity', 'text', 'SAMPLE QUANTITY'),
      signatureEl('cs_checked_by', 'CHECKED BY', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const batchPacking = roleSection(
    'sec_batch_packing_record',
    'BATCH PACKING RECORD',
    [
      headingLine('bp_heading', 'AFTER COMPLIANCE MATERIAL SHIFTED TO FINISHED GOODS'),
      fieldEl('bp_date_transfer_fg', 'date', 'DATE OF TRANSFER TO F.G'),
      headingLine('bp_note_heading', 'Finished goods transfer note number and date'),
      fieldEl('bp_note_reference', 'text', ''),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const labelSection = roleSection(
    'sec_lable_of_the_product',
    'LABLE OF THE PRODUCT:-',
    [
      el('product_label_image', 'image', {
        label: 'Product Label',
        src: labelSrc,
        width: 60,
        caption: `${spec.productName} - ${spec.catalogueNo}`,
        align: 'left',
        required: true,
      }),
      fieldEl('label_product_name', 'text', 'PRODUCT NAME', { defaultValue: spec.productName }),
      fieldEl('label_catalogue_no', 'text', 'CATALOGUE NO.', { defaultValue: spec.catalogueNo }),
      fieldEl('label_batch_no', 'text', 'BATCH NO.'),
      fieldEl('label_mfg_date', 'date', 'MFG. DATE'),
      fieldEl('label_expiry_date', 'date', 'EXP. DATE'),
      signatureEl('label_done_by', 'Done By', { showStatement: true }, 'DONE_BY'),
    ],
    [{ id: 'DONE_BY', label: 'Done By' }],
    users,
  );

  const dispatch = roleSection(
    'sec_material_dispatch_record',
    'MATERIAL DISPATCH RECORD',
    [
      tableEl(
        'disp_table',
        [
          ['customer_name', 'NAME OF CUSTOMER', 34, 'text'],
          ['bill_no', 'BILL NO.', 20, 'text'],
          ['date_of_dispatch', 'DATE OF DISPATCH', 22, 'date'],
          ['qty_dispatched', 'QTY DISPATCHED', 24, 'number'],
        ],
        { rows: 6, lockRows: false, showRowNumbers: false, minRowHeight: 24 },
      ),
      paragraph('disp_signatory', 'Authorized Signatory\n(PRODUCTION ENGG)', { bold: true }),
      signatureEl('disp_done_by', 'Done By', {}, 'DONE_BY'),
      signatureEl('disp_checked_by', 'Checked By', {}, 'CHECKED_BY'),
    ],
    [
      { id: 'DONE_BY', label: 'Done By' },
      { id: 'CHECKED_BY', label: 'Checked By' },
    ],
    users,
  );

  const document = {
    schemaVersion: 2,
    page: {
      size: 'A4',
      orientation: 'portrait',
      margins: { top: 27, right: 14, bottom: 22, left: 14 },
      background: '#ffffff',
    },
    header: {
      show: true,
      companyName: spec.companyName ?? 'SURETECH MEDICAL INC.',
      companyAddress: '333 Khurana Compound, I.B. Patel Road, Goregaon East, Mumbai-400063',
      title: 'BATCH MANUFACTURING RECORD',
      logoUrl: '',
      logoWidth: 16,
      logoHeight: 16,
      logoAlign: 'left',
      accentColor: '#14212b',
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
    settings: {
      etoStockEnabled: true,
    },
    sections: [
      batchDetails,
      rawMaterialQc,
      rawMaterialConsumption,
      manufacturing,
      inprocess,
      packing,
      sealing,
      visual,
      sterilization,
      labelling,
      sterilityTest,
      betTest,
      controlSample,
      batchPacking,
      labelSection,
      dispatch,
    ],
  };

  return normalizeDocument(document, spec.templateName);
}

function formatDisplayDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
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

async function createAndPublishProductTemplate(
  spec: ProductBmrSpec,
  actor: AuthUser,
  adminId: Types.ObjectId | undefined,
  users: Record<string, string>,
): Promise<IBMRTemplate> {
  const document = buildProductBmrDocument(spec, users);
  const effectiveDisplay = formatDisplayDate(spec.effectiveDate);
  const template = await BMRTemplate.create({
    name: spec.templateName,
    description:
      `Batch Manufacturing Record for ${spec.productName} - ` +
      `${spec.companyName ?? 'Suretech Medical Inc.'} (Doc ID ${spec.docId}, ` +
      `Issue No. ${spec.issueNo ?? '01'}, Effective Date ${effectiveDisplay})`,
    status: 'DRAFT',
    docId: spec.docId,
    issueNo: spec.issueNo ?? '01',
    revisionNo: 1,
    effectiveDate: spec.effectiveDate,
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
    return BMRTemplateVersion.create({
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
  };

  const draft = await snapshot('DRAFT', 'Initial draft');
  template.draftVersionId = draft._id as Types.ObjectId;
  await template.save();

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
    comment: `Initial controlled issue transcribed from ${spec.docId}.`,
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
    reason: `Seeded ${spec.templateName} BMR template`,
  });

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
    reason: `Seeded ${spec.templateName} BMR template`,
  });

  await BMRTemplateVersion.updateMany(
    { templateId: template._id, status: 'PUBLISHED', _id: { $ne: review._id } },
    { $set: { status: 'SUPERSEDED' } },
  );
  review.status = 'PUBLISHED';
  review.issueNo = spec.issueNo ?? '01';
  review.effectiveDate = spec.effectiveDate;
  review.publishedBy = adminId;
  review.publishedAt = new Date();
  await review.save();
  template.status = 'PUBLISHED';
  template.issueNo = spec.issueNo ?? '01';
  template.effectiveDate = spec.effectiveDate;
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

export interface SeedProductBmrResult {
  created: string[];
  skippedExisting: string[];
  productsCreated: number;
  assignmentsCreated: number;
  processTemplatesCreated: number;
}

const PRODUCT_PROCESS_STAGES = [
  'RAW_MATERIAL_QC',
  'MANUFACTURING',
  'IN_PROCESS_QC',
  'VISUAL_INSPECTION',
  'PACKING',
  'SEALING',
  'STERILIZATION',
  'LABELLING',
  'STERILITY_TEST',
  'BET_TEST',
  'QA_REVIEW',
  'FINISHED_GOODS',
  'DISPATCH',
];

/**
 * Create the legacy ProcessTemplate that batch creation requires (`Product.processTemplateId`).
 * Product-wise BMR structure comes from the assigned BMRTemplate; this template only supplies
 * the process parameters snapshot (sealing modes/SOPs, ETO grams, QC checks, stages).
 */
async function createProcessTemplateForSpec(spec: ProductBmrSpec, productId: Types.ObjectId) {
  return ProcessTemplate.create({
    productId,
    name: `${spec.productName} BMR Template`,
    version: 1,
    stages: PRODUCT_PROCESS_STAGES,
    sealingParams: {
      temperatureC: spec.sealingModes[0]?.temperatureC ?? 200,
      sopRef: spec.sealingModes[0]?.sopRef ?? 'SOP/MF/011',
    },
    sterilizationParams: {
      temperatureC: 55,
      durationHours: 4,
      etoCartridgeGrams: spec.etoGrams,
      sopRef: spec.etoSop,
    },
    sterilitySop: spec.sterilitySop ?? 'SOP/QC/018',
    betSop: spec.betSop ?? 'SOP/QC/026',
    storageCondition: 'Store at Room Temperature',
    rmQcChecks: spec.rmQcChecks,
    ipqcChecks: spec.ipqcChecks,
    docId: spec.docId,
    bmrIssueNo: spec.issueNo ?? '01',
    bmrEffectiveDate: spec.effectiveDate,
    manufacturingInstruction: spec.manufacturingSteps.join('\n'),
    rawMaterials: spec.rawMaterials.map((name) => ({ name })),
    manufacturingSteps: spec.manufacturingSteps.map((step) => ({ step })),
    sealingModes: spec.sealingModes,
    packingType: spec.packingType,
    extraSections: [],
    optionalStages: [],
    isActive: true,
  });
}

/**
 * Idempotent seed for the 37 product BMRs.
 * - Never updates an already existing template (preserves user edits).
 * - Creates the product when missing and links it to the controlled template.
 * - Safe to run repeatedly: existing template/product/assignment rows are kept.
 */
export async function ensureProductBmrTemplates(
  options: { keys?: string[]; skipExisting?: boolean } = {},
): Promise<SeedProductBmrResult> {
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

  const userRows = await User.find({}, { role: 1 }).lean();
  const roleToUser: Record<string, string> = {};
  for (const u of userRows as Array<Record<string, any>>) {
    if (u?.role && !roleToUser[String(u.role)]) roleToUser[String(u.role)] = String(u._id);
  }
  const users: Record<string, string> = {
    DONE_BY: '',
    CHECKED_BY: '',
    VERIFIED_BY: '',
    ISSUED_BY: '',
    PRODUCTION_CHEMIST: roleToUser.PRODUCTION_CHEMIST ?? '',
    QC_OFFICER: roleToUser.QC_OFFICER ?? '',
    PACKING_OPERATOR: roleToUser.PACKING_OPERATOR ?? '',
    STERILIZATION_OPERATOR: roleToUser.STERILIZATION_OPERATOR ?? '',
    QA_APPROVER: roleToUser.QA_APPROVER ?? '',
    DISPATCH_USER: roleToUser.DISPATCH_USER ?? '',
  };
  const wantedKeys = options.keys?.length ? new Set(options.keys) : null;
  const result: SeedProductBmrResult = {
    created: [],
    skippedExisting: [],
    productsCreated: 0,
    assignmentsCreated: 0,
    processTemplatesCreated: 0,
  };

  for (const rawSpec of PRODUCT_BMR_SPECS) {
    if (wantedKeys && !wantedKeys.has(rawSpec.key)) continue;
    const spec = rawSpec;
    let template: any = await BMRTemplate.findOne({ name: spec.templateName, docId: spec.docId });
    let templateCreated = false;

    if (!template) {
      // Build with per-section user assignments.
      const docUsers = buildSectionUserMap(users, spec);
      // The template document is built inside createAndPublish... using the map.
      template = await createAndPublishProductTemplate(spec, actor, adminId, docUsers);
      templateCreated = true;
      result.created.push(spec.key);
      console.log(`Created and published BMR template: ${template.name} (${template.docId})`);
    } else {
      result.skippedExisting.push(spec.key);
      console.log(`Skipped existing BMR template: ${template.name} (${template.docId})`);
    }

    let product = await Product.findOne({ catalogueNo: spec.catalogueNo });
    if (!product) {
      product = await Product.create({
        name: spec.productName,
        catalogueNo: spec.catalogueNo,
        size: spec.size,
        description: `${spec.productName} - BMR Doc ${spec.docId}`,
        defaultBatchSize: spec.defaultBatchSize,
        shelfLifeMonths: 60,
        bmrTemplateId: template._id,
        isActive: true,
      });
      result.productsCreated += 1;
      console.log(`Created product: ${spec.catalogueNo} (${spec.productName})`);
    } else if (!product.bmrTemplateId) {
      product.bmrTemplateId = template._id as Types.ObjectId;
      await product.save();
    }

    if (templateCreated || !product.bmrTemplateId || String(product.bmrTemplateId) === String(template._id)) {
      const assignment = await BMRProductAssignment.findOne({ productId: product._id });
      if (!assignment) {
        await BMRProductAssignment.create({
          templateId: template._id,
          productId: product._id,
          assignedBy: adminId,
          assignedAt: new Date(),
        });
        result.assignmentsCreated += 1;
      } else if (String(assignment.templateId) !== String(template._id)) {
        assignment.templateId = template._id as Types.ObjectId;
        assignment.assignedBy = adminId;
        assignment.assignedAt = new Date();
        await assignment.save();
      }
      if (String(product.bmrTemplateId) !== String(template._id)) {
        product.bmrTemplateId = template._id as Types.ObjectId;
        await product.save();
      }
    }

    // Batch creation requires Product.processTemplateId. Seeded product templates
    // originally created products without one; link an idempotent ProcessTemplate
    // (never overwriting an existing linked template).
    const existingProcessTemplate = product.processTemplateId
      ? await ProcessTemplate.findById(product.processTemplateId).lean()
      : null;
    if (!existingProcessTemplate) {
      const processTemplate = await createProcessTemplateForSpec(spec, product._id as Types.ObjectId);
      product.processTemplateId = processTemplate._id as Types.ObjectId;
      await product.save();
      result.processTemplatesCreated += 1;
    }
  }

  return result;
}

/**
 * Section role map: buildProductBmrDocument uses role ids DONE_BY, CHECKED_BY,
 * VERIFIED_BY, ISSUED_BY. To give sections the appropriate template-controlled
 * signer we map each section's role at build time by using a synthetic user
 * map stored on each built section after construction (kept simple and
 * deterministic here).
 */
function buildSectionUserMap(
  users: Record<string, string>,
  spec: ProductBmrSpec,
): Record<string, string> {
  // The generic builder assigns these defaults to every section; acceptable
  // for all sections because the section role definitions are controlled and
  // a QC/Production/QA workflow is enforced.
  void spec;
  return {
    ...users,
    DONE_BY: users.PRODUCTION_CHEMIST,
    CHECKED_BY: users.QC_OFFICER,
    VERIFIED_BY: users.QA_APPROVER,
    ISSUED_BY: users.QC_OFFICER,
  };
}

export function buildProductBmrPreview(key: string, users: Record<string, string> = {}): Record<string, any> | null {
  const spec = PRODUCT_BMR_SPECS.find((s) => s.key === key);
  if (!spec) return null;
  return buildProductBmrDocument(spec, {
    DONE_BY: users.DONE_BY ?? '',
    CHECKED_BY: users.CHECKED_BY ?? '',
    VERIFIED_BY: users.VERIFIED_BY ?? '',
    ISSUED_BY: users.ISSUED_BY ?? '',
    ...users,
  });
}
