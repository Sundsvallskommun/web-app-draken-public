import { mockHandledMunicipalityId, mockMunicipalityId } from './helpers/mock-data';

const AN_UNHANDLED_MUNICIPALITY = '2260';

const renderMunicipalityWith = async (handled: string) => {
  vi.stubEnv('AOT_MUNICIPALITY_IDS', handled);
  vi.resetModules();
  return (await import('@/services/municipality.service')).renderMunicipality;
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("renders in the application's own municipality when the caller asks for none", async () => {
  const renderMunicipality = await renderMunicipalityWith(mockHandledMunicipalityId);

  expect(renderMunicipality(undefined)).toBe(mockMunicipalityId);
});

it('renders in a municipality the variable names', async () => {
  const renderMunicipality = await renderMunicipalityWith(mockHandledMunicipalityId);

  expect(renderMunicipality(mockHandledMunicipalityId)).toBe(mockHandledMunicipalityId);
});

it('reads every municipality the variable lists, however it is spaced', async () => {
  const renderMunicipality = await renderMunicipalityWith(` ${mockHandledMunicipalityId} , ${AN_UNHANDLED_MUNICIPALITY} ,`);

  expect(renderMunicipality(mockHandledMunicipalityId)).toBe(mockHandledMunicipalityId);
  expect(renderMunicipality(AN_UNHANDLED_MUNICIPALITY)).toBe(AN_UNHANDLED_MUNICIPALITY);
});

it('refuses a municipality the variable does not name, since the caller chooses it', async () => {
  const renderMunicipality = await renderMunicipalityWith(mockHandledMunicipalityId);

  expect(() => renderMunicipality(AN_UNHANDLED_MUNICIPALITY)).toThrowError(expect.objectContaining({ status: 400 }) as Error);
});

it('handles its own municipality and no other when the variable names none', async () => {
  const renderMunicipality = await renderMunicipalityWith('');

  expect(renderMunicipality(mockMunicipalityId)).toBe(mockMunicipalityId);
  expect(() => renderMunicipality(mockHandledMunicipalityId)).toThrowError(expect.objectContaining({ status: 400 }) as Error);
});
