import type { InspectionProtocolTemplate } from '../types';

/** Tillsynsprotokoll inre tillsyn: a desk inspection of the permit holder, the checks made as the control points. */
export const INTERNAL_INSPECTION_TEMPLATE: InspectionProtocolTemplate = {
  key: 'internal_inspection',
  label: 'Inre tillsyn',
  identifier: 'aot-internal-inspection-protocol',
  schema: { name: 'aot_internal_inspection_protocol' },
  controlPoints: [
    'Granskning via upplysningstjänsten Syna/Svensk faktakontroll',
    'Belastningsregistret',
    'Skatteverket',
    'Kronofogden',
    'Annat',
  ],
  sections: [
    {
      key: 'business',
      title: 'Verksamhet',
      position: 'before',
      columns: 2,
      fields: [
        { kind: 'text', key: 'businessName', label: 'Verksamhetens namn', prefill: 'permitHolderName' },
        { kind: 'text', key: 'businessOrgNumber', label: 'Organisationsnummer', prefill: 'permitHolderOrgNumber' },
        { kind: 'text', key: 'businessAddress', label: 'Adress' },
        { kind: 'text', key: 'businessType', label: 'Typ av verksamhet' },
      ],
    },
    {
      key: 'inspection',
      title: 'Utförd tillsyn',
      position: 'before',
      columns: 2,
      fields: [
        { kind: 'text', key: 'inspectionType', label: 'Typ av tillsyn' },
        { kind: 'date', key: 'inspectionDate', label: 'Datum', prefill: 'today', narrow: true },
        { kind: 'text', key: 'inspectionScope', label: 'Tillsynen omfattar' },
        { kind: 'text', key: 'inspectorName', label: 'Utförd av', prefill: 'inspector' },
        { kind: 'text', key: 'inspectorRole', label: 'Roll' },
      ],
    },
    {
      key: 'summary',
      title: 'Summering av tillsyn',
      position: 'after',
      fields: [
        {
          kind: 'choice',
          key: 'summary',
          label: 'Summering av utfall',
          options: [
            { value: 'approved', label: 'Tillsynen avslutas utan vidare åtgärd', parameter: 'summaryApproved' },
            {
              value: 'actionRequired',
              label: 'Tillsynen avslutas med brister',
              parameter: 'summaryApprovedActionRequired',
              followUp: [
                { kind: 'textarea', key: 'summaryActionRequiredText', label: 'Brister och krav på åtgärd' },
                { kind: 'date', key: 'followUpDate', label: 'Uppföljning av åtgärd senast', narrow: true },
              ],
            },
          ],
        },
      ],
    },
  ],
};
