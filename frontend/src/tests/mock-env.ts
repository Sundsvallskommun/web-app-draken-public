// Shared mock values for unit tests (src/**/*.test.ts) and the Playwright suite (e2e/).
export const mockEnv = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api',
  application_name: process.env.NEXT_PUBLIC_APPLICATION ?? '',
  mockPersonNumber: '199001012385',
  // The same test person number written the way a form is read, with a hyphen.
  mockPersonNumberDashed: '19900101-2385',
  // A second test person number (Skatteverket), for a second person on the same errand. Not a real person.
  mockSecondaryPersonNumber: '198104122380',
  mockSecondaryPersonNumberDashed: '19810412-2380',
  mockInvalidPersonNumber: '199001012386',
  mockNonexistentPersonNumber: '199909092380',
  // Test person number (Skatteverket) used by the PT errand fixture's owner.
  mockPtPersonNumber: '199001162396',
  // A third fake person (also used in e2e fixtures), for tests where several stakeholders need distinct identities.
  mockTertiaryPersonNumber: '197311194612',
  mockTertiaryPersonNumberDashed: '19731119-4612',
  mockOrganizationNumber: '556026-9986',
  mockInvalidOrganizationNumber: '556026-9987',
  // A second company beside mockOrganizationNumber. Luhn-valid so it formats like one; not a company we know of.
  mockSecondaryOrganizationNumber: '556999-9997',
  mockEmail: 'a@example.com',
  mockRecipientEmail: ' mail@example.com',
  // A message to several recipients with a copy. example.com is reserved, so these cannot reach a real person.
  mockSharedRecipientEmails: [
    'to1@example.com',
    'to2@example.com',
    'to3@example.com',
    'to4@example.com',
    'to5@example.com',
  ],
  mockCcEmail: 'cc@example.com',
  mockPhoneNumber: '0701740635',
  mockPhoneNumberCountryCode: '+46701740635',
  // Distinct from mockPhoneNumber so two stakeholders in the same view don't share a number
  // (avoids strict-mode collisions when asserting per-stakeholder phone). PTS test range.
  mockSecondaryPhoneNumber: '0701740636',
  // Landlines from the PTS test ranges 08-46500400–46500499 and 0980-319200–319299 (shortest and longest area code)
  mockLandlinePhoneNumber: '0846500456',
  mockLongAreaCodeLandlinePhoneNumber: '0980319247',
  mockAdUsername: 'abc01abc',
  mockFirstName: 'Test',
  mockLastName: 'Testsson',
  // Shaped like an errand number; it does not identify any real errand.
  mockErrandNumber: 'AOT-26010000',
  mockCompanyName: 'Testbolaget AB',
  // Fake addresses: no real street, and Swedish postal codes never start with 0. Postal codes keep the
  // space users often type, so code under test can show it normalizes.
  mockCompanyAddress: { street: 'Testgatan 1', postalCode: '000 01', city: 'Teststad' },
  // The premises (besöksadress) — distinct from the company address so tests can tell the sources apart.
  mockPremisesAddress: { street: 'Testgatan 2', postalCode: '000 02', city: 'Teststad' },
  // A non-owner stakeholder's address, distinct from both of the above.
  mockContactAddress: { street: 'Testgatan 3', postalCode: '000 03', city: 'Teststad' },
  // LicensedBusiness (serveringsställen) identifiers; they do not identify any real premises.
  mockLicensedBusinessAddressId: '9ce333ec-a473-438b-8406-a71e957dc107',
  mockSecondaryLicensedBusinessAddressId: '5d4c3b2a-1908-4f7e-8d6c-5b4a39281706',
  mockRestaurantNumberId: '7b1d2c3e-4f50-4a61-8b72-9c83d4e5f601',
  mockRestaurantNumber: '22810001',
  mockSecondaryRestaurantNumber: '22810002',
  mockAssignmentId: '3f2e1d0c-b9a8-4765-8432-10fedcba9876',
  mockPremisesName: 'Testkrogen',
} as const;
