export interface PermissionOption {
  key: string;
  label: string;
}

export interface PermissionGroup {
  title: string;
  description?: string;
  permissions: PermissionOption[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    title: 'Products & BMR Templates',
    description: 'Create, edit, delete, approve and assign products and BMR templates.',
    permissions: [{ key: 'products:manage', label: 'Manage products & BMR templates' }],
  },
  {
    title: 'SOPs',
    description: 'Create, edit, delete and upload SOP documents.',
    permissions: [{ key: 'sops:manage', label: 'Manage SOPs' }],
  },
  {
    title: 'ETO Cartridge & Sterilization',
    description: 'Manage ETO cartridges and edit sterilization records.',
    permissions: [
      { key: 'eto_cartridge:manage', label: 'Manage ETO cartridges' },
      { key: 'sterilization:edit', label: 'Edit sterilization stage' },
    ],
  },
  {
    title: 'Users, Masters & System',
    permissions: [
      { key: 'users:manage', label: 'Manage users, passwords & permissions' },
      { key: 'rawMaterials:manage', label: 'Manage raw materials' },
      { key: 'system:configure', label: 'Configure system settings' },
      { key: 'audit:view', label: 'View audit trail' },
    ],
  },
  {
    title: 'Batches',
    permissions: [
      { key: 'batches:view_all', label: 'View all batches' },
      { key: 'batches:create', label: 'Create batches' },
      { key: 'batches:edit_production', label: 'Edit production records' },
      { key: 'batches:submit_production', label: 'Submit production records' },
      { key: 'batch:hold', label: 'Put batch on hold' },
      { key: 'batch:cancel', label: 'Cancel batch' },
      { key: 'batch:request_correction', label: 'Request correction / unlock stage' },
      { key: 'reports:view', label: 'View reports' },
      { key: 'pdf:generate', label: 'Generate BMR PDF' },
    ],
  },
  {
    title: 'Batch Stages',
    permissions: [
      { key: 'rm_qc:edit', label: 'RM QC entry' },
      { key: 'rm_qc:approve', label: 'RM QC approval' },
      { key: 'rm_consumption:edit', label: 'RM consumption entry' },
      { key: 'manufacturing:edit', label: 'Manufacturing entry' },
      { key: 'ipqc:edit', label: 'In-process QC entry' },
      { key: 'visual_inspection:edit', label: 'Visual inspection entry' },
      { key: 'packing:edit', label: 'Packing entry' },
      { key: 'sealing:edit', label: 'Sealing entry' },
      { key: 'labelling:edit', label: 'Labelling entry' },
      { key: 'sterility:edit', label: 'Sterility test entry' },
      { key: 'bet:edit', label: 'BET test entry' },
    ],
  },
  {
    title: 'QA, Release & Dispatch',
    permissions: [
      { key: 'qa:review', label: 'QA review' },
      { key: 'qa:release', label: 'QA release / approve' },
      { key: 'finished_goods:transfer', label: 'Transfer to finished goods' },
      { key: 'dispatch:create', label: 'Create dispatch' },
      { key: 'dispatch:confirm', label: 'Confirm dispatch' },
    ],
  },
];

export const ALL_PERMISSIONS: string[] = PERMISSION_GROUPS.flatMap((group) =>
  group.permissions.map((permission) => permission.key),
);
