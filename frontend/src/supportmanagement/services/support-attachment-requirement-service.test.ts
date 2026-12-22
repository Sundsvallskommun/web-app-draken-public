import type { AttachmentPurpose } from '@common/data-contracts/supportmanagement/data-contracts';
import type { RJSFSchema } from '@rjsf/utils';
import { describe, expect, test } from 'vitest';

import {
  attachmentPurposeOptions,
  attachmentRequirementsOfSchema,
  missingAttachments,
  requiredAttachments,
} from './support-attachment-requirement-service';
import type { SupportAttachment } from './support-attachment-service';

const attachment = (purpose?: string): SupportAttachment => ({
  id: `attachment-${purpose ?? 'none'}`,
  fileName: 'fil.pdf',
  mimeType: 'application/pdf',
  ...(purpose ? { purpose: { id: 'purpose-id', name: purpose } } : {}),
});

/** The declaration of the published folköl schemas, read from the jsonschema service 2026-11-05. */
const FOLKOL_SCHEMA: RJSFSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  'x-attachments': [
    {
      key: 'POWER_OF_ATTORNEY',
      label: 'Fullmakt',
      requiredWhen: {
        properties: { arDuFirmatecknare: { const: 'NEJ' } },
        required: ['arDuFirmatecknare'],
      },
    },
    {
      key: 'SELF_MONITORING_PROGRAM',
      label: 'Egenkontrollprogram',
      requiredWhen: {
        properties: { egenkontrollprogramFolkol: { const: 'JA' } },
        required: ['egenkontrollprogramFolkol'],
      },
    },
    { key: 'FOOD_BUSINESS_REGISTRATION', label: 'Livsmedelsregistrering från miljökontoret' },
  ],
} as RJSFSchema;

/**
 * The three levels the published schemas use, as the permanent serving schema spells them out: an
 * empty condition is always required, a condition is required when the answers match it, and no
 * condition at all is offered but never demanded.
 */
const EVERY_LEVEL_SCHEMA: RJSFSchema = {
  'x-attachments': [
    { key: 'BUDGET', label: 'Budget', requiredWhen: {} },
    {
      key: 'POWER_OF_ATTORNEY',
      label: 'Fullmakt',
      requiredWhen: { properties: { isAuthorizedSignatory: { const: 'NO' } }, required: ['isAuthorizedSignatory'] },
    },
    { key: 'MENU', label: 'Meny' },
  ],
} as RJSFSchema;

const keysOf = (requirements: { key: string }[]) => requirements.map((requirement) => requirement.key);

describe('attachmentRequirementsOfSchema', () => {
  test('reads what the errand type asks for', () => {
    expect(keysOf(attachmentRequirementsOfSchema(FOLKOL_SCHEMA))).toEqual([
      'POWER_OF_ATTORNEY',
      'SELF_MONITORING_PROGRAM',
      'FOOD_BUSINESS_REGISTRATION',
    ]);
  });

  test('a schema that asks for no attachments has none', () => {
    expect(attachmentRequirementsOfSchema({ type: 'object' })).toEqual([]);
    expect(attachmentRequirementsOfSchema(undefined)).toEqual([]);
    expect(attachmentRequirementsOfSchema({ 'x-attachments': {} } as RJSFSchema)).toEqual([]);
  });

  test('skips a malformed entry instead of dropping the whole list', () => {
    const schema = {
      'x-attachments': [
        { label: 'Utan nyckel' },
        { key: 'WITHOUT_LABEL' },
        'inte ens ett objekt',
        { key: 'FLOOR_PLAN', label: 'Planritning' },
      ],
    } as RJSFSchema;

    expect(keysOf(attachmentRequirementsOfSchema(schema))).toEqual(['FLOOR_PLAN']);
  });
});

describe('requiredAttachments', () => {
  test('asks for nothing while the answers have not been given', () => {
    expect(requiredAttachments(FOLKOL_SCHEMA, {})).toEqual([]);
    expect(requiredAttachments(FOLKOL_SCHEMA, undefined)).toEqual([]);
  });

  test('asks for the attachment the answer calls for', () => {
    expect(keysOf(requiredAttachments(FOLKOL_SCHEMA, { arDuFirmatecknare: 'NEJ' }))).toEqual(['POWER_OF_ATTORNEY']);
  });

  test('leaves the attachment alone when the answer points the other way', () => {
    expect(requiredAttachments(FOLKOL_SCHEMA, { arDuFirmatecknare: 'JA' })).toEqual([]);
  });

  test('asks for several when several answers call for them', () => {
    const answers = { arDuFirmatecknare: 'NEJ', egenkontrollprogramFolkol: 'JA' };

    expect(keysOf(requiredAttachments(FOLKOL_SCHEMA, answers))).toEqual([
      'POWER_OF_ATTORNEY',
      'SELF_MONITORING_PROGRAM',
    ]);
  });

  test('never asks for an attachment the schema declared without a condition', () => {
    const answers = { arDuFirmatecknare: 'NEJ', egenkontrollprogramFolkol: 'JA' };

    expect(keysOf(requiredAttachments(FOLKOL_SCHEMA, answers))).not.toContain('FOOD_BUSINESS_REGISTRATION');
  });

  test('treats a condition it cannot compile as not triggered', () => {
    const schema = {
      'x-attachments': [{ key: 'BROKEN', label: 'Trasig', requiredWhen: { type: 'inte-en-typ' } }],
    } as RJSFSchema;

    expect(requiredAttachments(schema, { anything: true })).toEqual([]);
  });
});

describe('missingAttachments', () => {
  const answers = { arDuFirmatecknare: 'NEJ', egenkontrollprogramFolkol: 'JA' };

  test('counts an uploaded attachment with the right purpose as delivered', () => {
    const delivered = [attachment('POWER_OF_ATTORNEY'), attachment('SELF_MONITORING_PROGRAM')];

    expect(missingAttachments(FOLKOL_SCHEMA, answers, delivered)).toEqual([]);
  });

  test('names what is still missing', () => {
    expect(keysOf(missingAttachments(FOLKOL_SCHEMA, answers, [attachment('POWER_OF_ATTORNEY')]))).toEqual([
      'SELF_MONITORING_PROGRAM',
    ]);
  });

  test('an attachment without a purpose answers for nothing', () => {
    expect(keysOf(missingAttachments(FOLKOL_SCHEMA, answers, [attachment()]))).toEqual([
      'POWER_OF_ATTORNEY',
      'SELF_MONITORING_PROGRAM',
    ]);
  });

  test('an errand with no attachments at all misses everything asked for', () => {
    expect(keysOf(missingAttachments(FOLKOL_SCHEMA, answers, undefined))).toEqual([
      'POWER_OF_ATTORNEY',
      'SELF_MONITORING_PROGRAM',
    ]);
  });

  test('misses nothing while the form is unanswered', () => {
    expect(missingAttachments(FOLKOL_SCHEMA, {}, undefined)).toEqual([]);
  });
});

describe('the three levels the published schemas use', () => {
  test('an empty condition means the attachment is always required', () => {
    expect(keysOf(requiredAttachments(EVERY_LEVEL_SCHEMA, {}))).toEqual(['BUDGET']);
    expect(keysOf(requiredAttachments(EVERY_LEVEL_SCHEMA, undefined))).toEqual(['BUDGET']);
  });

  test('a condition is required once the answers match it', () => {
    expect(keysOf(requiredAttachments(EVERY_LEVEL_SCHEMA, { isAuthorizedSignatory: 'NO' }))).toEqual([
      'BUDGET',
      'POWER_OF_ATTORNEY',
    ]);
  });

  test('no condition at all is offered but never demanded', () => {
    const answers = { isAuthorizedSignatory: 'NO' };

    expect(keysOf(requiredAttachments(EVERY_LEVEL_SCHEMA, answers))).not.toContain('MENU');
    expect(keysOf(missingAttachments(EVERY_LEVEL_SCHEMA, answers, undefined))).not.toContain('MENU');
  });
});

describe('attachmentPurposeOptions', () => {
  const GROUP_LABELS = { errandType: 'Bilagor som ärendetypen begär', other: 'Övriga bilagetyper' };

  const PURPOSES: AttachmentPurpose[] = [
    { id: 'id-menu', name: 'MENU', displayName: 'Matsedel', sortOrder: 3 },
    { id: 'id-budget', name: 'BUDGET', displayName: 'Budgetunderlag', sortOrder: 2 },
    { id: 'id-power', name: 'POWER_OF_ATTORNEY', displayName: 'Fullmaktshandling', sortOrder: 1 },
    { id: 'id-decision', name: 'DECISION_BASIS', displayName: 'Beslutsunderlag', sortOrder: 4 },
    { id: 'id-old', name: 'OLD_PURPOSE', displayName: 'Utgången typ', sortOrder: 5, deprecated: true },
    { name: 'WITHOUT_ID', displayName: 'Saknar id' },
  ];

  const DRAWINGS: AttachmentPurpose[] = [
    { id: 'id-floor-plan', name: 'FLOOR_PLAN', displayName: 'Planritning', sortOrder: 6 },
    { id: 'id-serving-area', name: 'SERVING_AREA_DRAWING', displayName: 'Ritning över serveringsyta', sortOrder: 7 },
    { id: 'id-kitchen', name: 'KITCHEN_FLOOR_PLAN', displayName: 'Planritning kök', sortOrder: 8 },
  ];

  const SERVING_AREA_SCHEMA = {
    'x-attachments': [{ key: 'FLOOR_PLAN', label: 'Ritning över serveringsyta och område' }],
  } as RJSFSchema;

  const labelsOf = (options: { label: string }[]) => options.map((option) => option.label);

  test('the errand type comes first, in the schema order and with the schema wording', () => {
    const options = attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, PURPOSES, GROUP_LABELS);

    expect(options.slice(0, 3)).toEqual([
      { id: 'id-budget', label: 'Budget', group: GROUP_LABELS.errandType },
      { id: 'id-power', label: 'Fullmakt', group: GROUP_LABELS.errandType },
      { id: 'id-menu', label: 'Meny', group: GROUP_LABELS.errandType },
    ]);
  });

  test('the rest of the namespace follows under its own group, by sort order', () => {
    const options = attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, PURPOSES, GROUP_LABELS);

    expect(options.slice(3)).toEqual([{ id: 'id-decision', label: 'Beslutsunderlag', group: GROUP_LABELS.other }]);
  });

  test('a purpose without an id, and a deprecated one, are never offered', () => {
    expect(labelsOf(attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, PURPOSES, GROUP_LABELS))).not.toContain(
      'Utgången typ'
    );
    expect(labelsOf(attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, PURPOSES, GROUP_LABELS))).not.toContain('Saknar id');
  });

  test('without a schema every purpose is offered ungrouped, as before', () => {
    const options = attachmentPurposeOptions(null, PURPOSES, GROUP_LABELS);

    expect(options).toEqual([
      { id: 'id-power', label: 'Fullmaktshandling' },
      { id: 'id-budget', label: 'Budgetunderlag' },
      { id: 'id-menu', label: 'Matsedel' },
      { id: 'id-decision', label: 'Beslutsunderlag' },
    ]);
  });

  test('a schema whose keys the namespace does not know leaves the list ungrouped', () => {
    const schema = { 'x-attachments': [{ key: 'UNKNOWN_KEY', label: 'Okänd bilaga' }] } as RJSFSchema;

    expect(attachmentPurposeOptions(schema, PURPOSES, GROUP_LABELS).every((option) => !option.group)).toBe(true);
  });

  test('no purposes at all gives no options', () => {
    expect(attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, undefined, GROUP_LABELS)).toEqual([]);
  });

  test('the errand type is offered its own drawing and none of the other errand types drawings', () => {
    const options = attachmentPurposeOptions(SERVING_AREA_SCHEMA, [...PURPOSES, ...DRAWINGS], GROUP_LABELS);

    expect(options).toContainEqual({
      id: 'id-floor-plan',
      label: 'Ritning över serveringsyta och område',
      group: GROUP_LABELS.errandType,
    });
    expect(labelsOf(options)).not.toContain('Ritning över serveringsyta');
    expect(labelsOf(options)).not.toContain('Planritning kök');
  });

  test('an errand type that asks for no drawing is offered all of them, as before', () => {
    const options = attachmentPurposeOptions(EVERY_LEVEL_SCHEMA, [...PURPOSES, ...DRAWINGS], GROUP_LABELS);

    expect(labelsOf(options)).toContain('Planritning');
    expect(labelsOf(options)).toContain('Ritning över serveringsyta');
    expect(labelsOf(options)).toContain('Planritning kök');
  });

  test('the drawing the handler reworks is not one of the applicants, and stays offered', () => {
    const final: AttachmentPurpose = {
      id: 'id-final',
      name: 'FINAL_DRAWING',
      displayName: 'Slutgiltig ritning',
      sortOrder: 1,
    };
    const options = attachmentPurposeOptions(SERVING_AREA_SCHEMA, [...PURPOSES, ...DRAWINGS, final], GROUP_LABELS);

    expect(labelsOf(options)).toContain('Slutgiltig ritning');
  });
});
