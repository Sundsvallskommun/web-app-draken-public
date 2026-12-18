import { getLegalEntityEngagements } from '@common/services/legal-entity-service';
import type { RJSFSchema } from '@rjsf/utils';
import { beforeEach, expect, test, vi } from 'vitest';

import { mockEnv } from '../../tests/mock-env';
import type { SupportErrand, SupportStakeholderFormModel } from './support-errand-service';
import { supportFinancingAmount } from './support-financial-suitability-service';
import {
  collectInvestigationBasisParameters,
  type InvestigationBasisFacts,
  type InvestigationBasisInput,
  investigationBasisParameters,
} from './support-investigation-basis-service';
import { emptySupportMeasureRow, type SupportMeasureRow } from './support-measure-service';
import { withAssessment, withEngagements, withKnowledgeTests, withMotivation, withPbi } from './support-pbi-service';

vi.mock('@common/components/json/utils/schema-utils', () => ({ getRjsfSchema: vi.fn(async () => null) }));
vi.mock('@common/services/legal-entity-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCompanyProfileByPartyId: vi.fn(async () => ({ form: 'Aktiebolag' })),
  getLegalEntityEngagements: vi.fn(async () => []),
}));
vi.mock('./support-statement-service', () => ({
  getSupportStatements: vi.fn(async () => [
    {
      id: 'st-1',
      counterpartyName: 'Polismyndigheten',
      sentAt: '2026-05-12T09:00:00Z',
      outcome: 'NO_REMARK',
    },
  ]),
}));

beforeEach(() => vi.clearAllMocks());

const AXEL_IDENTITY = mockEnv.mockPersonNumber;
const ERICA_IDENTITY = mockEnv.mockSecondaryPersonNumber;
// The company data writes organization numbers without a hyphen; the mock keeps the one users type.
const undashed = (organizationNumber: string) => organizationNumber.replace('-', '');
const APPLICANT_ORG = mockEnv.mockOrganizationNumber;
const ASSOCIATED_ORG = undashed(mockEnv.mockSecondaryOrganizationNumber);
const ASSOCIATED_COMPANY = { organizationNumber: ASSOCIATED_ORG, name: 'Testfastigheter AB' };
const chosenCompany = (organizationNumber: string, name = '', roles = '') => ({ organizationNumber, name, roles });

const translate = (key: string): string =>
  ({
    'common:knowledge_test.status.approved': 'Godkänt',
    'common:knowledge_test.types.permanent_public': 'Stadigvarande tillstånd till allmänheten',
    'common:premises.right_of_disposal.proven': 'Ja',
    'common:personal_suitability.assessment.approved': 'Godkänd',
  }[key] ?? key);

const person = (internalId: string, firstName: string, lastName: string, role: string): SupportStakeholderFormModel =>
  withPbi(
    {
      internalId,
      externalId: `party-${internalId}`,
      firstName,
      lastName,
      personNumber: '',
      parameters: [],
    } as never,
    { source: 'COMPANY', role }
  );

const axel = withKnowledgeTests(
  withMotivation(
    withEngagements(person('axel', 'Axel', 'Hellman', 'Styrelseledamot'), [
      chosenCompany(ASSOCIATED_ORG, ASSOCIATED_COMPANY.name, 'Styrelseledamot'),
    ]),
    'Daglig drift'
  ),
  [
    { type: 'PERMANENT_PUBLIC', status: 'APPROVED', testedAt: '2026-05-26', comment: 'Första försöket' },
    { type: 'Eget prov hos annan kommun', status: 'APPROVED', testedAt: '2026-05-30', comment: '' },
  ]
);

const erica = withMotivation(person('erica', 'Erica', 'Fritz', 'Styrelsesuppleant'), 'Står i baren');

const SECTION_TEXTS: [key: string, text: string][] = [
  ['financial_suitability', '<p>Ekonomin bedöms ordnad.</p>'],
  ['premises', '<p>Överblickbarheten är god.</p>'],
  ['lease', '<p>Hyresavtal till 2029.</p>'],
  ['fire_safety', '<p>Två utrymningsvägar.</p>'],
  ['food_and_beverages', '<p>Lättdrycker finns.</p>'],
  ['staffing', '<p>Fem personer i tjänst.</p>'],
  ['communication', '<p>Remissvaren skickades</p><p>2026-05-29 via e-post.</p>'],
  ['child_perspective', '<p>Ingen skola i närheten.</p>'],
  ['ownership', '<p>Bolaget ägs av två fysiska personer.</p>'],
  ['legal_basis', '<h3>Alkohollag (2010:1622)</h3><h4>8 kap. 12 §</h4>'],
];

const investigation = {
  id: 'inv-1',
  summary: '<ol><li>bevilja ansökan</li><li>förena tillståndet med villkor om ordningsvakter</li></ol>',
  conclusion: '<p>Kraven är uppfyllda.</p>',
  recommendation: 'APPROVAL',
  recommendationMotivation: '<p>Bevilja stadigvarande tillstånd.</p><p>Serveringstiden är 11.00-23.00.</p>',
  sections: SECTION_TEXTS.map(([sectionKey, text], index) => ({
    id: `s${index}`,
    sectionKey,
    text,
    sortOrder: index + 1,
    ...(sectionKey === 'premises' && {
      jsonParameters: [
        {
          key: 'aot_investigation_premises_section',
          schemaId: '2281_aot_investigation_premises_section_1.0',
          value: { inspectedAt: '2026-05-21', rightOfDisposal: { status: 'PROVEN', note: 'Hyresavtal 2026-05-01' } },
        },
      ],
    }),
  })),
};

const errand = {
  id: 'errand-1',
  errandNumber: mockEnv.mockErrandNumber,
  created: '2026-04-15T08:12:00Z',
  assignedUserId: mockEnv.mockAdUsername,
  labels: [
    { classification: 'CATEGORY', resourceName: 'ALCOHOL', displayName: 'Alkohol' },
    { classification: 'TYPE', resourceName: 'SERVING', displayName: 'Stadigvarande serveringstillstånd' },
  ],
  parameters: [
    { key: 'APPLICATION_COMPLETE_AT', values: ['2026-05-04'] },
    // Left behind on an errand from before the move; the underlay reads the section's.
    { key: 'PREMISES_INSPECTED_AT', values: ['2026-01-01'] },
  ],
  customer: [
    {
      internalId: 'owner',
      externalId: 'party-owner',
      organizationName: mockEnv.mockCompanyName,
      organizationNumber: APPLICANT_ORG,
      address: mockEnv.mockCompanyAddress.street,
      zipCode: mockEnv.mockCompanyAddress.postalCode,
      city: mockEnv.mockCompanyAddress.city,
      parameters: [],
    },
  ],
  contacts: [axel, erica],
} as unknown as SupportErrand;

const FORM = {
  premisesName: mockEnv.mockPremisesName,
  servingAudience: 'PUBLIC',
  beverages: ['STRONG_BEER', 'WINE'],
  businessOrientationTypes: ['RESTAURANT'],
  publicServingPeriod: 'ALL_YEAR',
  publicServingHoursIndoor: { from: '11:00:00', to: '23:00:00' },
  publicServingHoursOutdoor: { from: '11:00:00', to: '23:00:00' },
  servesFood: 'YES',
  premisesRightOfUseDocuments: ['LEASE_AGREEMENT'],
  businessOrientationDescription: '<p>Social mötesplats för bygden.</p>',
  orderAndSobriety: '<p>Inga spelningar.</p>',
  responsibleServingStaff: [
    { firstName: 'Erica', lastName: 'Fritz', dateOfBirth: '1985-04-12', fromDate: '2026-11-01' },
    { firstName: 'Axel', lastName: 'Hellman', dateOfBirth: '1990-09-30' },
  ],
  seating: { seatsIndoor: '32', seatsOutdoor: '100' },
  maxPersonsInPremises: { maxPersons: '50' },
  bankLoans: [{ lender: 'Testbanken', amountSek: '25000' }],
  financingNotes: '<p>Aktieägartillskott vid behov.</p>',
};

const SCHEMA = {
  properties: {
    servingAudience: {
      oneOf: [{ const: 'PUBLIC', title: 'Enbart till allmänheten' }],
    },
    beverages: {
      items: {
        oneOf: [
          { const: 'STRONG_BEER', title: 'Starköl' },
          { const: 'WINE', title: 'Vin' },
        ],
      },
    },
    businessOrientationTypes: { items: { oneOf: [{ const: 'RESTAURANT', title: 'Restaurang' }] } },
    publicServingPeriod: { oneOf: [{ const: 'ALL_YEAR', title: 'Året runt' }] },
    servesFood: { oneOf: [{ const: 'YES', title: 'Ja' }] },
    premisesRightOfUseDocuments: { items: { oneOf: [{ const: 'LEASE_AGREEMENT', title: 'Hyresavtal' }] } },
  },
} as unknown as RJSFSchema;

const COMPANY_ENGAGEMENTS = [
  {
    name: 'Axel Hellman',
    identity: { code: AXEL_IDENTITY, type: 'PERSONNUMMER' },
    relations: [{ description: 'Verkställande direktör' }, { description: 'Styrelseledamot' }],
  },
  {
    name: 'Erica Fritz',
    identity: { code: ERICA_IDENTITY, type: 'PERSONNUMMER' },
    relations: [{ description: 'Styrelsesuppleant' }],
  },
  {
    name: 'Rickard Jonsson',
    identity: { code: mockEnv.mockTertiaryPersonNumber, type: 'PERSONNUMMER' },
    relations: [{ description: 'Styrelseledamot' }],
  },
  {
    name: 'Granskad Revision AB',
    identity: { code: mockEnv.mockNonexistentPersonNumber, type: 'PERSONNUMMER' },
    relations: [{ description: 'Revisor' }],
  },
];

const STATEMENTS = [
  {
    id: 'st-1',
    counterpartyName: 'Polismyndigheten',
    sentAt: '2026-05-12T09:00:00Z',
    respondedAt: '2026-05-20T13:00:00Z',
    outcome: 'NO_REMARK',
    responseText: '<p>Ingen erinran.</p>',
  },
  {
    id: 'st-2',
    counterpartyName: 'Medelpads Räddningstjänstförbund',
    sentAt: '2026-05-12T09:00:00Z',
    respondedAt: '2026-05-18T13:00:00Z',
    outcome: 'NO_REMARK',
    responseText: 'Inget att erinra.',
  },
  { id: 'st-3', counterpartyName: 'Miljökontoret' },
  { id: 'st-4', counterpartyName: 'Skatteverket', sentAt: '2026-05-12T09:00:00Z' },
];

const METADATA = {
  namespace: 'ALKT',
  decisionOutcomes: [{ name: 'APPROVAL', displayName: 'Bevilja' }],
  statementOutcomes: [{ name: 'NO_REMARK', displayName: 'Ingen erinran' }],
};

const input = (over: Partial<InvestigationBasisInput> = {}): InvestigationBasisInput => ({
  errand,
  namespace: 'ALKT',
  form: FORM,
  schema: SCHEMA,
  investigation,
  statements: STATEMENTS as never,
  attachments: [
    { fileName: 'planritning-testkrogen.pdf', purpose: { name: 'FLOOR_PLAN' } },
    { fileName: 'meny-testkrogen.pdf', purpose: { name: 'MENU' } },
    { fileName: 'dryckesmeny-testkrogen.pdf', purpose: { name: 'DRINKS_MENU' } },
    { fileName: 'ovrigt.pdf', purpose: { name: 'OTHER' } },
  ] as never,
  companyProfile: { form: 'Aktiebolag' },
  companyEngagements: COMPANY_ENGAGEMENTS,
  actionPoints: [],
  origin: undefined,
  metadata: METADATA as never,
  handlerName: 'Annika Jansson',
  today: '2026-06-05',
  translate,
  ...over,
});

const built = () => investigationBasisParameters(input());

test('the errand and the handler name the document the board reads', () => {
  const parameters = built();

  expect(parameters.documentDate).toBe('2026-06-05');
  expect(parameters.caseNumber).toBe(mockEnv.mockErrandNumber);
  expect(parameters.caseType).toBe('stadigvarande serveringstillstånd');
  expect(parameters.handlerName).toBe('Annika Jansson');
  expect(parameters.handlerTitle).toBe('handläggare');
  expect(parameters.issuedByUnit).toBe('Alkohol- och tobaksenheten');
  expect(parameters.applicant).toEqual({
    name: mockEnv.mockCompanyName,
    orgNumber: APPLICANT_ORG,
    street: mockEnv.mockCompanyAddress.street,
    postalAddress: `${mockEnv.mockCompanyAddress.postalCode} ${mockEnv.mockCompanyAddress.city}`,
  });
});

test('the underlay is issued by the authority the permit belongs to, read off the premises municipality', () => {
  const inMunicipality = (code: string) =>
    investigationBasisParameters(
      input({ errand: { ...errand, parameters: [{ key: 'premisesMunicipalityId', values: [code] }] } as never })
    );

  expect(inMunicipality('2281').issuedByAuthority).toBe('Individ- och arbetsmarknadsförvaltningen, Sundsvalls kommun');
  expect(inMunicipality('2262').issuedByAuthority).toBe('Miljö- och byggkontoret, Timrå kommun');
  expect(inMunicipality('2262').issuedByUnit).toBe('Alkohol- och tobaksenheten');
});

test('an errand registered before the e-service asked for a municipality is issued by Sundsvall, which it was', () => {
  expect(built().issuedByAuthority).toBe('Individ- och arbetsmarknadsförvaltningen, Sundsvalls kommun');
});

test('every written examination goes to the field the template prints it in', () => {
  const parameters = built();

  expect(parameters.company.ownershipHtml).toBe('<p>Bolaget ägs av två fysiska personer.</p>');
  expect(parameters.investigation.financialAssessmentHtml).toBe('<p>Ekonomin bedöms ordnad.</p>');
  expect(parameters.investigation.premisesRemarksHtml).toBe('<p>Överblickbarheten är god.</p>');
  expect(parameters.premises.leaseHtml).toBe('<p>Hyresavtal till 2029.</p>');
  expect(parameters.premises.fireSafetyHtml).toBe('<p>Två utrymningsvägar.</p>');
  expect(parameters.application.foodAndBeveragesHtml).toBe('<p>Lättdrycker finns.</p>');
  expect(parameters.application.staffingHtml).toBe('<p>Fem personer i tjänst.</p>');
  expect(parameters.childPerspectiveHtml).toBe('<p>Ingen skola i närheten.</p>');
});

test('the communication is the one text sent without markup, its paragraphs kept apart', () => {
  expect(built().communication).toBe('Remissvaren skickades\n2026-05-29 via e-post.');
});

test('a script in a written examination never reaches the template', () => {
  const sections = [{ id: 's1', sectionKey: 'lease', text: '<p>Hyra</p><script>alert(1)</script>', sortOrder: 5 }];

  const parameters = investigationBasisParameters(input({ investigation: { ...investigation, sections } }));

  expect(parameters.premises.leaseHtml).toBe('<p>Hyra</p>');
});

test('the people of influence are named by the errand, and the company data gives their personal number', () => {
  const people = built().personsOfInfluence;

  expect(people.map((candidate) => candidate.name)).toEqual(['Axel Hellman', 'Erica Fritz']);
  expect(people[0].personalNumber).toBe(mockEnv.mockPersonNumberDashed);
  expect(people[0].roles).toBe('Verkställande direktör, Styrelseledamot');
  expect(people[0].motivation).toBe('Daglig drift');
});

test('the name on the errand is the one printed, since the filed decision basis reads it too', () => {
  const renamed = { ...axel, lastName: 'Hellman-Berg', personNumber: AXEL_IDENTITY };

  const [axelsRow] = investigationBasisParameters(
    input({ errand: { ...errand, contacts: [renamed, erica] } as SupportErrand })
  ).personsOfInfluence;

  expect(axelsRow.name).toBe('Axel Hellman-Berg');
  expect(axelsRow.personalNumber).toBe(mockEnv.mockPersonNumberDashed);
});

test('a postal code kept without its space is written as postal codes are written in Sweden', () => {
  const owner = { ...(errand.customer ?? [])[0], zipCode: '85230' };

  const parameters = investigationBasisParameters(input({ errand: { ...errand, customer: [owner] } as SupportErrand }));

  expect(parameters.applicant.postalAddress).toBe(`852 30 ${mockEnv.mockCompanyAddress.city}`);
});

test('a person of influence carries every knowledge test, the first one where the template prints one', () => {
  const [axelsRow] = built().personsOfInfluence;

  expect(axelsRow.knowledgeTest).toEqual({
    statusLabel: 'Godkänt',
    testType: 'Stadigvarande tillstånd till allmänheten',
    testedAt: '2026-05-26',
    comment: 'Första försöket',
  });
  expect(axelsRow.knowledgeTests).toHaveLength(2);
  expect(axelsRow.knowledgeTests[1].testType).toBe('Eget prov hos annan kommun');
});

test('a person without a test gets an empty one, since the template reads its fields either way', () => {
  const [, ericasRow] = built().personsOfInfluence;

  expect(ericasRow.knowledgeTest).toEqual({ statusLabel: '', testType: '', testedAt: '', comment: '' });
  expect(ericasRow.knowledgeTests).toEqual([]);
});

test('a person marked by hand is listed too, without a personal number the errand never kept', () => {
  const byHand = withPbi(
    { internalId: 'mats', firstName: 'Mats', lastName: 'Molin', personNumber: '', parameters: [] } as never,
    { source: 'MANUAL', role: 'Faktisk företrädare' }
  );

  const people = investigationBasisParameters(
    input({ errand: { ...errand, contacts: [axel, erica, byHand] } as SupportErrand })
  ).personsOfInfluence;

  expect(people.map((candidate) => candidate.name)).toEqual(['Axel Hellman', 'Erica Fritz', 'Mats Molin']);
  expect(people[2]).toMatchObject({ personalNumber: '', roles: 'Faktisk företrädare' });
});

test('the company people who are not marked are listed apart, and an auditor is left out', () => {
  const officers = built().company.otherOfficers;

  expect(officers.map((officer) => officer.name)).toEqual(['Rickard Jonsson']);
  expect(officers[0]).toMatchObject({
    personalNumber: mockEnv.mockTertiaryPersonNumberDashed,
    roles: 'Styrelseledamot',
  });
});

test('the companies ticked for the people of influence are named once each, carrying every connection', () => {
  const parameters = investigationBasisParameters(
    input({
      errand: {
        ...errand,
        contacts: [
          axel,
          withEngagements(erica, [
            chosenCompany(ASSOCIATED_ORG),
            chosenCompany(mockEnv.mockInvalidOrganizationNumber, 'Oklart AB', 'Delägare'),
          ]),
        ],
      } as SupportErrand,
    })
  );

  expect(parameters.investigatedCompanies).toEqual([
    {
      name: ASSOCIATED_COMPANY.name,
      orgNumber: mockEnv.mockSecondaryOrganizationNumber,
      connection: 'Axel Hellman, Styrelseledamot; Erica Fritz',
    },
    {
      name: 'Oklart AB',
      orgNumber: mockEnv.mockInvalidOrganizationNumber,
      connection: 'Erica Fritz, Delägare',
    },
  ]);
});

test('the application is read with the texts of the schema version it was filed against', () => {
  const application = built().application;

  expect(application.receivedAt).toBe('2026-04-15');
  expect(application.completeAt).toBe('2026-05-04');
  expect(application.servingTo).toBe('Enbart till allmänheten');
  expect(application.beverages).toBe('Starköl, Vin');
  expect(application.orientation).toBe('Restaurang');
  expect(application.period).toBe('Året runt');
  expect(application.rightOfDisposal).toBe('Hyresavtal');
  expect(application.servesFood).toBe('Ja');
  expect(application.servingHours).toEqual(['Inomhus, allmänheten 11:00–23:00', 'Utomhus, allmänheten 11:00–23:00']);
  expect(application.menuFiles).toEqual(['meny-testkrogen.pdf']);
  expect(application.drinksMenuFiles).toEqual(['dryckesmeny-testkrogen.pdf']);
});

test('the staff of the application is read with date of birth and start date', () => {
  expect(built().application.responsibleStaff).toEqual([
    { name: 'Erica Fritz', dateOfBirth: '1985-04-12', fromDate: '2026-11-01', personalNumber: '' },
    { name: 'Axel Hellman', dateOfBirth: '1990-09-30', fromDate: '', personalNumber: '' },
  ]);
});

test('the financing of the application travels as its own rows', () => {
  const financing = built().application.financing;

  expect(financing.sources).toEqual([
    { kind: 'Banklån', lender: 'Testbanken', amount: supportFinancingAmount('25000') },
  ]);
  expect(financing.notesHtml).toBe('<p>Aktieägartillskott vid behov.</p>');
});

test('the premises carry what the application asks and what the handler established', () => {
  const premises = built().premises;

  expect(premises.name).toBe(mockEnv.mockPremisesName);
  expect(premises.seatsIndoor).toBe('32');
  expect(premises.seatsOutdoor).toBe('100');
  expect(premises.maxPersons).toBe('50');
  expect(premises.inspectedAt).toBe('2026-05-21');
  expect(premises.rightOfDisposalLabel).toBe('Ja');
  expect(premises.rightOfDisposalNote).toBe('Hyresavtal 2026-05-01');
  expect(premises.floorPlanFiles).toEqual(['planritning-testkrogen.pdf']);
  expect(premises.fireSafety).toBe('Medelpads Räddningstjänstförbund: Ingen erinran');
});

test('a referral is a row once it has gone out, answered or not', () => {
  const statements = built().statements;

  expect(statements.map((statement) => statement.counterparty)).toEqual([
    'Polismyndigheten',
    'Medelpads Räddningstjänstförbund',
    'Skatteverket',
  ]);
  expect(statements[0]).toEqual({
    counterparty: 'Polismyndigheten',
    sentAt: '2026-05-12',
    respondedAt: '2026-05-20',
    outcomeLabel: 'Ingen erinran',
    responseText: 'Ingen erinran.',
  });
});

test('a referral still waiting is sent without an answer, which the template reports as such', () => {
  const waiting = built().statements.find((statement) => statement.counterparty === 'Skatteverket');

  expect(waiting).toEqual({
    counterparty: 'Skatteverket',
    sentAt: '2026-05-12',
    respondedAt: '',
    outcomeLabel: '',
    responseText: '',
  });
});

test('a referral of its own stands under the name the handler gave its document', () => {
  const ofItsOwn = {
    counterpartyName: 'Annan instans',
    title: 'Yttrande från fastighetsägaren',
    attachments: [{ id: 'a1' }],
  };
  const parameters = investigationBasisParameters(input({ statements: [ofItsOwn] as never }));

  // A document is all it has: no date, no outcome, and still a row, since the document is the point.
  expect(parameters.statements).toEqual([
    { counterparty: 'Yttrande från fastighetsägaren', sentAt: '', respondedAt: '', outcomeLabel: '', responseText: '' },
  ]);
});

test('a referral whose underlay was generated but never sent is no row either', () => {
  const generated = { counterpartyName: 'Skatteverket', attachments: [{ id: 'a1' }] };
  const parameters = investigationBasisParameters(input({ statements: [generated] as never }));

  expect(parameters.statements).toEqual([]);
});

test('a referral card opened but never sent is not a row at all', () => {
  expect(built().statements.map((statement) => statement.counterparty)).not.toContain('Miljökontoret');
});

test('the laws the permit is examined against are the ones left in Lagrum', () => {
  expect(built().legislationHtml).toBe('<h3>Alkohollag (2010:1622)</h3><h4>8 kap. 12 §</h4>');
});

test('a Lagrum nobody has written is sent empty, since the template leaves the heading out', () => {
  const parameters = investigationBasisParameters(input({ investigation: { ...investigation, sections: [] } }));

  expect(parameters.legislationHtml).toBe('');
});

test('the proposal is the att-list the handler wrote, as markup and as one line per point', () => {
  expect(built().proposal.html).toBe(
    '<ol><li>bevilja ansökan</li><li>förena tillståndet med villkor om ordningsvakter</li></ol>'
  );
  expect(built().proposal.points).toEqual(['bevilja ansökan', 'förena tillståndet med villkor om ordningsvakter']);
});

test('the motivation is no part of the proposal, since the document prints it under the assessment', () => {
  const parameters = investigationBasisParameters(input({ investigation: { ...investigation, summary: undefined } }));

  expect(parameters.proposal.html).toBe('');
  expect(parameters.proposal.points).toEqual([]);
  expect(parameters.investigation.recommendationMotivationHtml).toBe(
    '<p>Bevilja stadigvarande tillstånd.</p><p>Serveringstiden är 11.00-23.00.</p>'
  );
  expect(parameters.investigation.recommendationLabel).toBe('Bevilja');
});

test('an investigation that has only been started says what is missing instead of printing a blank', () => {
  const parameters = investigationBasisParameters({
    errand: undefined,
    namespace: undefined,
    form: undefined,
    schema: null,
    investigation: undefined,
    statements: [],
    attachments: [],
    companyProfile: undefined,
    companyEngagements: [],
    actionPoints: [],
    origin: undefined,
    metadata: undefined,
    handlerName: '',
    today: '2026-06-05',
    translate,
  });

  expect(Object.values(parameters.application).every((value) => value !== undefined)).toBe(true);

  // The examinations nobody wrote say so, since the template would otherwise leave them out entirely.
  expect(parameters.company.ownershipHtml).toBe('Information saknas');
  expect(parameters.premises.leaseHtml).toBe('Information saknas');
  expect(parameters.premises.fireSafetyHtml).toBe('Information saknas');
  expect(parameters.application.staffingHtml).toBe('Information saknas');
  expect(parameters.application.foodAndBeveragesHtml).toBe('Information saknas');
  expect(parameters.investigation.premisesRemarksHtml).toBe('Information saknas');
  expect(parameters.investigation.financialAssessmentHtml).toBe('Information saknas');
  expect(parameters.communication).toBe('Information saknas');
  expect(parameters.childPerspectiveHtml).toBe('Information saknas');

  expect(parameters.personsOfInfluence).toEqual([]);
  expect(parameters.proposal.html).toBe('');
  expect(parameters.proposal.points).toEqual([]);
  expect(parameters.premises.previousPermits).toEqual([]);
});

test('what the template itself has a word for is sent empty, so no note lands inside its sentences', () => {
  const parameters = investigationBasisParameters({
    errand: undefined,
    namespace: undefined,
    form: undefined,
    schema: null,
    investigation: undefined,
    statements: [],
    attachments: [],
    companyProfile: undefined,
    companyEngagements: [],
    actionPoints: [],
    origin: undefined,
    metadata: undefined,
    handlerName: '',
    today: '2026-06-05',
    translate,
  });

  expect(parameters.premises.name).toBe('');
  expect(parameters.premises.inspectedAt).toBe('');
  expect(parameters.premises.seatsIndoor).toBe('');
  expect(parameters.application.completeAt).toBe('');
  expect(parameters.application.knowledgeBasis).toBe('');
  expect(parameters.investigation.conclusionHtml).toBe('');
  expect(parameters.company.shareCapital).toBe('');
  expect(parameters.company.totalShares).toBe('');
  expect(parameters.company.signatory).toBe('');
});

test('a row the handler wrote keeps its empty cells, so no note lands inside a line', () => {
  const [axelsRow] = built().personsOfInfluence;

  expect(axelsRow.knowledgeTests[1].comment).toBe('');
});

// The fields of the template's own example call. A field it does not get is one it objects to.
const TEMPLATE_FIELDS = [
  'documentDate',
  'caseNumber',
  'caseType',
  'handlerName',
  'handlerTitle',
  'issuedByUnit',
  'issuedByAuthority',
  'communication',
  'childPerspectiveHtml',
  'legislationHtml',
  'proposal.html',
  'proposal.points',
  'applicant.name',
  'applicant.orgNumber',
  'applicant.street',
  'applicant.postalAddress',
  'company.form',
  'company.shareCapital',
  'company.totalShares',
  'company.owners',
  'company.ownershipHtml',
  'company.signatory',
  'company.otherOfficers',
  'investigatedCompanies',
  'application.receivedAt',
  'application.completeAt',
  'application.servingTo',
  'application.beverages',
  'application.period',
  'application.servingHours',
  'application.orientation',
  'application.orientationHtml',
  'application.businessDescriptionHtml',
  'application.orderAndSobrietyHtml',
  'application.rightOfDisposal',
  'application.knowledgeBasis',
  'application.responsibleStaff',
  'application.staffingHtml',
  'application.servesFood',
  'application.menuFiles',
  'application.drinksMenuFiles',
  'application.foodAndBeveragesHtml',
  'application.financing.sources',
  'application.financing.notesHtml',
  'premises.name',
  'premises.street',
  'premises.postalAddress',
  'premises.seatsIndoor',
  'premises.seatsOutdoor',
  'premises.maxPersons',
  'premises.inspectedAt',
  'premises.rightOfDisposalLabel',
  'premises.rightOfDisposalNote',
  'premises.leaseHtml',
  'premises.servingAreaDescription',
  'premises.floorPlanFiles',
  'premises.previousPermits',
  'premises.fireSafety',
  'premises.fireSafetyHtml',
  'personsOfInfluence',
  'statements',
  'investigation.recommendationLabel',
  'investigation.financialAssessmentHtml',
  'investigation.premisesRemarksHtml',
  'investigation.conclusionHtml',
  'investigation.recommendationMotivationHtml',
];

const fieldOf = (parameters: object, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], parameters);

test('every field the template reads is sent, since one it does not get is one it objects to', () => {
  const parameters = built();

  expect(TEMPLATE_FIELDS.filter((path) => fieldOf(parameters, path) === undefined)).toEqual([]);
});

test('an investigation with nothing filled in still sends every field the template reads', () => {
  const parameters = investigationBasisParameters({
    errand: undefined,
    namespace: undefined,
    form: undefined,
    schema: null,
    investigation: undefined,
    statements: [],
    attachments: [],
    companyProfile: undefined,
    companyEngagements: [],
    actionPoints: [],
    origin: undefined,
    metadata: undefined,
    handlerName: '',
    today: '2026-06-05',
    translate,
  });

  expect(TEMPLATE_FIELDS.filter((path) => fieldOf(parameters, path) === undefined)).toEqual([]);
});

test('the knowledge of the law is claimed from the tests, the application not asking the question', () => {
  expect(built().application.knowledgeBasis).toBe('har godkänt kunskapsprov');
});

test('without an approved test nothing is claimed in the applicant name, and the template leaves the line out', () => {
  const booked = withKnowledgeTests(erica, [{ type: 'PERMANENT_PUBLIC', status: 'BOOKED', testedAt: '', comment: '' }]);

  const parameters = investigationBasisParameters(
    input({ errand: { ...errand, contacts: [booked] } as SupportErrand })
  );

  expect(parameters.application.knowledgeBasis).toBe('');
});

test('every test of every person travels, the template printing one line each', () => {
  const [axelsRow] = built().personsOfInfluence;

  expect(axelsRow.knowledgeTests.map((test) => [test.statusLabel, test.testType, test.testedAt])).toEqual([
    ['Godkänt', 'Stadigvarande tillstånd till allmänheten', '2026-05-26'],
    ['Godkänt', 'Eget prov hos annan kommun', '2026-05-30'],
  ]);
});

test('the verdict on each person of influence travels with them', () => {
  const judged = withAssessment(axel, { assessment: 'APPROVED', comment: 'Inget i vandeln' });

  const [axelsRow] = investigationBasisParameters(
    input({ errand: { ...errand, contacts: [judged] } as SupportErrand })
  ).personsOfInfluence;

  expect(axelsRow.assessmentLabel).toBe('Godkänd');
  expect(axelsRow.assessmentComment).toBe('Inget i vandeln');
});

test('what the handler established about the premises for the underlay travels with it', () => {
  const parameters = investigationBasisParameters(
    input({
      investigation: {
        ...investigation,
        sections: investigation.sections.map((section) =>
          section.sectionKey === 'premises'
            ? {
                ...section,
                jsonParameters: [
                  {
                    key: 'aot_investigation_premises_section',
                    schemaId: '2281_aot_investigation_premises_section_1.0',
                    value: { servingArea: { description: 'Matsalen, uteserveringen och bryggan' } },
                  },
                ],
              }
            : section
        ),
      },
    })
  );

  expect(parameters.premises.servingAreaDescription).toBe('Matsalen, uteserveringen och bryggan');
});

test('the company applying is not one of the companies the representatives are also engaged in', () => {
  const alsoTheApplicant = withEngagements(axel, [
    chosenCompany(undashed(APPLICANT_ORG), 'Testkrogen AB'),
    chosenCompany(ASSOCIATED_ORG, ASSOCIATED_COMPANY.name),
  ]);

  const parameters = investigationBasisParameters(
    input({ errand: { ...errand, contacts: [alsoTheApplicant, erica] } as SupportErrand })
  );

  expect(parameters.investigatedCompanies.map((company) => company.orgNumber)).toEqual([
    mockEnv.mockSecondaryOrganizationNumber,
  ]);
});

const factsOf = (over: Partial<InvestigationBasisFacts> = {}): InvestigationBasisFacts => ({
  errand,
  municipalityId: '2281',
  metadata: { ...METADATA, attachmentPurposes: [{ id: 'purpose-1', name: 'DECISION_BASIS' }] } as never,
  attachments: [],
  investigation,
  handlerName: 'Annika Jansson',
  today: '2026-06-05',
  translate,
  ...over,
});

test('what the preview is made of is read from the services, each failure leaving its own part out', async () => {
  vi.mocked(getLegalEntityEngagements).mockRejectedValue(new Error('no company data'));

  const parameters = await collectInvestigationBasisParameters(factsOf());

  expect(parameters.statements.map((statement) => statement.counterparty)).toEqual(['Polismyndigheten']);
  expect(parameters.company.otherOfficers).toEqual([]);
  expect(parameters.investigatedCompanies).toEqual([
    {
      name: ASSOCIATED_COMPANY.name,
      orgNumber: mockEnv.mockSecondaryOrganizationNumber,
      connection: 'Axel Hellman, Styrelseledamot',
    },
  ]);
  expect(parameters.caseNumber).toBe(mockEnv.mockErrandNumber);
});

const TOBACCO_LABELS = [
  { classification: 'CATEGORY', resourceName: 'TOBACCO', displayName: 'Tobak' },
  {
    classification: 'TYPE',
    resourceName: 'SALES_PERMIT_APPLICATION',
    displayName: 'Ansökan om försäljning av tobaksvaror',
  },
];

const tobaccoParameters = (sections: { sectionKey: string; text: string }[]) =>
  investigationBasisParameters(
    input({
      errand: { ...errand, labels: TOBACCO_LABELS } as never,
      form: {
        pointOfSaleName: 'Kiosken i Bergsåker',
        includesDistanceSelling: 'YES',
        distanceSellingWebsite: 'https://kiosken.se',
        includesParticularlyDangerousProducts: 'NO',
      },
      investigation: { ...investigation, sections } as never,
    })
  );

test('the tobacco underlay is handed the examinations the tobacco template prints', () => {
  const parameters = tobaccoParameters([
    { sectionKey: 'self_monitoring', text: '<p>Programmet är daterat 2026-01-10.</p>' },
    { sectionKey: 'sales_point', text: '<p>Butiken är en kiosk.</p>' },
  ]);

  expect(parameters.selfMonitoringHtml).toBe('<p>Programmet är daterat 2026-01-10.</p>');
  expect(parameters.investigation.premisesRemarksHtml).toBe('<p>Butiken är en kiosk.</p>');
  expect(parameters.exciseTaxHtml).toBe('');
});

test('the application answers about the point of sale reach the tobacco underlay', () => {
  const parameters = tobaccoParameters([]);

  expect(parameters.application.distanceSelling).toBe('common:investigation.answer_yes');
  expect(parameters.application.distanceSellingWebsite).toBe('https://kiosken.se');
  expect(parameters.application.particularlyDangerousProducts).toBe('common:investigation.answer_no');
  expect(parameters.application.supplierAgreement).toBe('');
});

test('an examination the errand type does not have is not reported as missing information', () => {
  const parameters = tobaccoParameters([]);

  expect(parameters.childPerspectiveHtml).toBe('');
  expect(parameters.premises.fireSafetyHtml).toBe('');
  expect(parameters.application.staffingHtml).toBe('');
  expect(parameters.selfMonitoringHtml).toBe('Information saknas');
  expect(parameters.company.ownershipHtml).toBe('Information saknas');
});

test('a serving permit still has every examination of its own noted when it is unwritten', () => {
  const parameters = investigationBasisParameters(
    input({ investigation: { ...investigation, sections: [] } as never })
  );

  expect(parameters.childPerspectiveHtml).toBe('Information saknas');
  expect(parameters.premises.fireSafetyHtml).toBe('Information saknas');
  expect(parameters.selfMonitoringHtml).toBe('');
});

const actionErrand = { ...errand, labels: [{ classification: 'TYPE', resourceName: 'MEASURES' }] } as never;

const actionPoint = (over: Partial<SupportMeasureRow> = {}): SupportMeasureRow => ({
  ...emptySupportMeasureRow('Sätt upp prislista'),
  ...over,
});

const actionErrandInput = (over: Partial<InvestigationBasisInput> = {}) =>
  input({
    errand: actionErrand,
    investigation: {
      sections: [
        { sectionKey: 'established_faults', text: 'Prislista saknades i serveringslokalen.' },
        { sectionKey: 'measures_taken', text: 'Prislistan är uppsatt.' },
        { sectionKey: 'permit_holder_statement', text: 'Bolaget har yttrat sig.' },
        { sectionKey: 'assessment', text: 'En varning är proportionerlig.' },
      ],
    } as never,
    actionPoints: [
      actionPoint({ goal: 'Synlig i baren', dueAt: '2026-11-10', result: 'COMPLETED', completedAt: '2026-11-12' }),
      actionPoint({
        title: 'Komplettera med lättdryck',
        dueAt: '2026-11-10',
        result: 'NOT_COMPLETED',
        completedAt: '2026-11-12',
      }),
    ],
    origin: {
      inspectionDate: '2026-10-28',
      inspectionErrandNumber: 'AOT-26100232',
      permitType: 'Stadigvarande serveringstillstånd',
      permitErrandNumber: 'AOT-26050044',
    },
    ...over,
  });

test('an action errand underlay reads the faults, the points and where the errand came from', () => {
  const parameters = investigationBasisParameters(actionErrandInput());

  expect(parameters.faultsHtml).toContain('Prislista saknades');
  expect(parameters.measuresTakenHtml).toContain('Prislistan är uppsatt');
  expect(parameters.permitHolderStatementHtml).toContain('Bolaget har yttrat sig');
  expect(parameters.assessmentHtml).toContain('En varning är proportionerlig');
  expect(parameters.inspectionDate).toBe('2026-10-28');
  expect(parameters.inspectionCaseNumber).toBe('AOT-26100232');
  expect(parameters.permitType).toBe('Stadigvarande serveringstillstånd');
  expect(parameters.permitCaseNumber).toBe('AOT-26050044');
});

// The service keeps the day a point was settled on and cannot clear it, so the date is carried only while the
// result still settles the point; otherwise it would contradict the result printed beside it.
test('a point carries its result as the handler reads it, and its date only while it is settled', () => {
  const parameters = investigationBasisParameters(actionErrandInput());

  expect(parameters.actionPoints).toEqual([
    {
      title: 'Sätt upp prislista',
      goal: 'Synlig i baren',
      dueAt: '2026-11-10',
      result: 'common:action_points.result.completed',
      completedAt: '2026-11-12',
    },
    {
      title: 'Komplettera med lättdryck',
      goal: '',
      dueAt: '2026-11-10',
      result: 'common:action_points.result.not_completed',
      completedAt: '',
    },
  ]);
});

test('an examination of an action errand that nobody wrote is noted as missing', () => {
  const parameters = investigationBasisParameters(actionErrandInput({ investigation: { sections: [] } as never }));

  expect(parameters.faultsHtml).toBe('Information saknas');
  expect(parameters.assessmentHtml).toBe('Information saknas');
  expect(parameters.childPerspectiveHtml).toBe('');
});
