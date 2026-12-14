import { CasedataStatusLabelComponent } from '@casedata/components/contract-overview/contracts-table.component';
import { ContractData, StakeholderWithPersonnumber } from '@casedata/interfaces/contract-data';
import {
  Address,
  Contract,
  ContractType,
  ExtraParameterGroup,
  IntervalType,
  InvoicedIn,
  LeaseType,
  Party,
  StakeholderRole,
  Status,
  TimeUnit,
} from '@casedata/interfaces/contracts';
import { isErrandLocked, validateAction } from '@casedata/services/casedata-errand-service';
import {
  contractToKopeavtal,
  contractToLagenhetsArrende,
  contractTypes,
  defaultKopeavtal,
  defaultLagenhetsarrende,
  errandStakeholderToContractStakeholder,
  getErrandContract,
  hasRecurringFee,
  isLeaseAgreement,
  leaseTypes,
  saveContract,
  saveContractToErrand,
  YEARLY_BILLING_MONTHS,
} from '@casedata/services/contract-service';
import { resolvePartyId } from '@common/services/adress-service';
import { getToastOptions } from '@common/utils/toast-message-settings';
import { yupResolver } from '@hookform/resolvers/yup';
import {
  Checkbox,
  FormControl,
  FormErrorMessage,
  FormLabel,
  Input,
  Select,
  Spinner,
  useConfirm,
  useSnackbar,
} from '@sk-web-gui/react';
import { useCasedataStore, useConfigStore, useUserStore } from '@stores/index';
import { Dispatch, FC, SetStateAction, useEffect, useState } from 'react';
import { FormProvider, Resolver, useForm } from 'react-hook-form';
import * as yup from 'yup';

import { ContractForm } from './contract-form';
import { ContractNavigation } from './contract-navigation';

const LESSEE_BILLING_PARTY_MESSAGE = 'En arrendator måste också vara fakturamottagare';
const INDEX_REQUIRED_MESSAGE = 'Ange ett indexår som det finns ett KPI-värde för (oktober)';

interface CasedataContractProps {
  update: () => void;
  setUnsaved: Dispatch<SetStateAction<boolean>>;
}

export const CasedataContractTab: FC<CasedataContractProps> = (props) => {
  const [existingContract, setExistingContract] = useState<ContractData | undefined>(undefined);

  let formSchema = yup
    .object({
      type: yup.string().required('Avtalstyp måste anges'),
      currentPeriod: yup.object().when(['type', 'status'], {
        is: (type: ContractType, status: Status) =>
          type !== ContractType.PURCHASE_AGREEMENT && status === Status.ACTIVE,
        then: (schema) =>
          schema.shape({
            startDate: yup
              .date()
              .nullable()
              .transform((value, original) => (original === '' ? null : value))
              .typeError('Ange ett giltigt datum')
              .required('Startdatum måste anges'),
            endDate: yup
              .date()
              .nullable()
              .transform((value, original) => (original === '' ? null : value))
              .min(yup.ref('startDate'), 'Slutdatum måste vara efter startdatum'),
          }),
        otherwise: (schema) =>
          schema.shape({
            startDate: yup
              .date()
              .nullable()
              .transform((value, original) => (original === '' ? null : value)),
            endDate: yup
              .date()
              .nullable()
              .transform((value, original) => (original === '' ? null : value))
              .min(yup.ref('startDate'), 'Slutdatum måste vara efter startdatum'),
          }),
      }),
      // Slutdatum får ligga bakåt i tiden (uppsägningsärenden kan registreras i efterhand).
      endDate: yup
        .date()
        .nullable()
        .transform((value, original) => (original === '' ? null : value)),
      notice: yup.object().when('type', {
        is: (type: ContractType) => type !== ContractType.PURCHASE_AGREEMENT,
        then: (schema) =>
          schema.shape({
            noticeDate: yup
              .date()
              .nullable()
              .transform((value, original) => (original === '' ? null : value)),
            terms: yup
              .array()
              .of(
                yup.object({
                  party: yup.string().oneOf(Object.keys(Party)).required('Part måste väljas'),
                  periodOfNotice: yup.string().when('party', {
                    is: (party: string) => party === 'ALL',
                    then: (schema) => schema.required('Uppsägningstid måste anges'),
                    otherwise: (schema) => schema,
                  }),
                  unit: yup.string().oneOf(Object.keys(TimeUnit)).required('Enhet måste väljas'),
                })
              )
              .min(1),
          }),
        otherwise: (schema) => schema,
      }),
      extension: yup.object({
        autoExtend: yup.boolean(),
        leaseExtension: yup.string().when('autoExtend', {
          is: (autoExtend: boolean) => autoExtend,
          then: (schema) =>
            schema.required('Antal måste anges').test('notEmpty', 'Antal måste väljas', (val) => !!val && val !== ''),
          otherwise: (schema) => schema,
        }),
        unit: yup.mixed<string>().when('autoExtend', {
          is: (autoExtend: boolean) => autoExtend,
          then: (schema) => schema.oneOf(Object.keys(TimeUnit), 'Välj enhet').required('Enhet måste väljas'),
          otherwise: (schema) => schema,
        }),
      }),
      invoicing: yup.object().when(['type', 'leaseType', 'status'], {
        is: (type: ContractType, leaseType: LeaseType, status: Status) =>
          hasRecurringFee(type, leaseType) && status === Status.ACTIVE,
        then: (schema) =>
          schema.shape({
            invoiceInterval: yup
              .mixed<string>()
              .oneOf(Object.keys(IntervalType), 'Välj intervall')
              .required('Intervall måste väljas'),
            invoicedIn: yup
              .mixed<string>()
              .oneOf(Object.keys(InvoicedIn), 'Välj förskott eller efterskott')
              .required('Förskott eller efterskott måste väljas'),
            yearlyBillingMonth: yup.number().when('invoiceInterval', {
              is: IntervalType.YEARLY,
              then: (monthSchema) =>
                monthSchema
                  .oneOf(
                    YEARLY_BILLING_MONTHS.map(({ month }) => month),
                    'Välj när fakturaunderlaget ska skapas'
                  )
                  .required('Välj när fakturaunderlaget ska skapas'),
            }),
          }),
      }),
      // With indexation on, an active contract must have an indexår that gave an October KPI value from SCB,
      // or the index would silently be dropped when it is saved (index fields are sent all-or-nothing). A
      // draft can still be saved, e.g. while SCB cannot be reached.
      fees: yup
        .object()
        .when(
          ['indexAdjusted', 'generateInvoice', 'type', 'leaseType', 'status'],
          ([indexAdjusted, generateInvoice, type, leaseType, status], schema) =>
            status === Status.ACTIVE &&
            indexAdjusted === 'true' &&
            generateInvoice === 'true' &&
            hasRecurringFee(type, leaseType)
              ? schema.shape({
                  indexNumber: yup
                    .number()
                    .transform((value, original) => (original === '' || original == null ? undefined : value))
                    .required(INDEX_REQUIRED_MESSAGE),
                })
              : schema
        ),
      extraParameters: yup
        .array()
        .when(
          ['generateInvoice', 'status', 'type', 'leaseType'],
          ([generateInvoice, status, type, leaseType], schema) => {
            // The Referens field is only shown for contract types with a recurring fee, so it can only be required there.
            if (status !== Status.ACTIVE || !hasRecurringFee(type, leaseType)) return schema;

            const baseSchema = schema.of(
              yup.object({
                name: yup.string().required(),
                parameters: yup.object(),
              })
            );

            const hasReferens =
              () => (extraParameters: { name: string; parameters: Record<string, unknown> }[] | undefined) =>
                extraParameters?.some((s) => s.parameters?.markup) ?? false;

            if (generateInvoice === 'true') {
              return baseSchema.test('has-referens', 'Referens måste anges', hasReferens());
            }

            return schema;
          }
        ),
      stakeholders: yup
        .array()
        .when(['type', 'leaseType', 'status', 'invoicing'], ([type, leaseType, status, invoicing], schema) => {
          const hasRole = (role: StakeholderRole) => (stakeholders: any[] | undefined) =>
            stakeholders?.some((s) => s.roles?.includes(role)) ?? false;
          // The fakturamottagare must be one of the arrendatorer, also when the contract is not billed.
          const hasLesseeBillingParty = (stakeholders: any[] | undefined) =>
            stakeholders?.some(
              (s) =>
                s.roles?.includes(StakeholderRole.LESSEE) && s.roles?.includes(StakeholderRole.PRIMARY_BILLING_PARTY)
            ) ?? false;

          const requireBillingParty =
            hasRecurringFee(type, leaseType) && !!invoicing?.invoicedIn && !!invoicing?.invoiceInterval;

          if (status !== Status.ACTIVE) {
            return requireBillingParty
              ? schema.test('has-lessee-billing-party', LESSEE_BILLING_PARTY_MESSAGE, hasLesseeBillingParty)
              : schema;
          }

          let baseSchema = schema.of(
            yup.object({
              roles: yup
                .array()
                .of(yup.string().oneOf(Object.keys(StakeholderRole)) as any)
                .min(1, 'Minst en roll måste anges'),
            })
          );

          if (requireBillingParty) {
            baseSchema = baseSchema.test(
              'has-lessee-billing-party',
              LESSEE_BILLING_PARTY_MESSAGE,
              hasLesseeBillingParty
            );
          }

          if (type === ContractType.PURCHASE_AGREEMENT) {
            return baseSchema
              .test(
                'has-buyer-and-seller',
                'Minst en köpare och en säljare måste anges',
                hasRole(StakeholderRole.BUYER) && hasRole(StakeholderRole.SELLER)
              )
              .test('has-buyer', 'Minst en köpare måste anges', hasRole(StakeholderRole.BUYER))
              .test('has-seller', 'Minst en säljare måste anges', hasRole(StakeholderRole.SELLER));
          }
          if (isLeaseAgreement(type)) {
            return baseSchema
              .test(
                'has-lessor-and-lessee',
                'Minst en upplåtare och en arrendator måste anges',
                hasRole(StakeholderRole.LESSOR) && hasRole(StakeholderRole.LESSEE)
              )
              .test('has-lessor', 'Minst en upplåtare måste anges', hasRole(StakeholderRole.LESSOR))
              .test('has-lessee', 'Minst en arrendator måste anges', hasRole(StakeholderRole.LESSEE));
          }
          return baseSchema.min(1, 'Minst en part måste anges');
        }),
    })
    .required();
  const municipalityId = useConfigStore((s) => s.municipalityId);
  const errand = useCasedataStore((s) => s.errand);
  const user = useUserStore((s) => s.user);
  const [loading, setIsLoading] = useState<string>();
  const toastMessage = useSnackbar();
  const confirm = useConfirm();
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const _a = errand ? validateAction(errand, user) : false;
    setAllowed(_a);
  }, [user, errand]);

  const contractForm = useForm<ContractData>({
    resolver: yupResolver(formSchema) as unknown as Resolver<ContractData>,
    defaultValues:
      existingContract?.type === ContractType.PURCHASE_AGREEMENT ? defaultKopeavtal : defaultLagenhetsarrende,
    mode: 'onSubmit',
  });

  // The RHF `stakeholders` field is the single source of truth for contract parties; the handlers below
  // mutate it directly. Population happens via `contractForm.reset(res)` on load and after save.
  const updateStakeholders = (next: StakeholderWithPersonnumber[]) => {
    contractForm.setValue('stakeholders', next as ContractData['stakeholders']);
    props.setUnsaved(true);
  };

  // A party still belongs on the contract only if it has at least one real contract role. CONTACT_PERSON
  // is an implicit/hidden role that the role-modal never manages, so it doesn't keep a party alive on its own.
  const hasContractRole = (party: StakeholderWithPersonnumber) =>
    (party.roles ?? []).some((r) => r !== StakeholderRole.CONTACT_PERSON);

  // Enforce a single fakturamottagare (PRIMARY_BILLING_PARTY) and drop parties left without any role.
  // `changedIndex` is the party the user just added/edited; it wins ownership of the billing role, so the
  // role is stripped from every other party. Parties with no contract role left are removed entirely.
  const reconcileParties = (parties: StakeholderWithPersonnumber[], changedIndex: number) => {
    const changed = parties[changedIndex];
    const withSingleBilling =
      changed && (changed.roles ?? []).includes(StakeholderRole.PRIMARY_BILLING_PARTY)
        ? parties.map((party, i) =>
            i === changedIndex
              ? party
              : { ...party, roles: (party.roles ?? []).filter((r) => r !== StakeholderRole.PRIMARY_BILLING_PARTY) }
          )
        : parties;
    return withSingleBilling.filter(hasContractRole);
  };

  // Handler to add a new party
  const handleAddParty = async (stakeholderId: string, roles: StakeholderRole[]) => {
    const stakeholder = errand?.stakeholders?.find((s) => String(s.id) === stakeholderId);
    if (!stakeholder) return;

    const partyId = await resolvePartyId(stakeholder.personId, stakeholder.organizationNumber);
    const contractStakeholder = errandStakeholderToContractStakeholder({ ...stakeholder, personId: partyId }, roles);
    const current = (contractForm.getValues('stakeholders') ?? []) as StakeholderWithPersonnumber[];
    const appended = [...current, contractStakeholder];
    updateStakeholders(reconcileParties(appended, appended.length - 1));
  };

  // Handler to edit party roles and/or address
  const handleEditParty = (index: number, newRoles: StakeholderRole[], address?: Address) => {
    const next = [...((contractForm.getValues('stakeholders') ?? []) as StakeholderWithPersonnumber[])];
    next[index] = { ...next[index], roles: newRoles, ...(address ? { address } : {}) };
    updateStakeholders(reconcileParties(next, index));
  };

  // Handler to remove a party
  const handleRemoveParty = (index: number) => {
    const next = ((contractForm.getValues('stakeholders') ?? []) as StakeholderWithPersonnumber[]).filter(
      (_, i) => i !== index
    );
    updateStakeholders(next);
  };

  const changeBadgeColor = (inId: string) => {
    let element = document.getElementById(inId);
    if (element !== null) {
      if (element.style.backgroundColor.includes('gray')) {
        element.style.backgroundColor = 'black';
      } else {
        element.style.backgroundColor = 'lightgray';
      }
    }
  };

  const onSave = async (data: ContractData) => {
    setIsLoading('Sparar avtal..');
    const isNewContract = !data.contractId;

    return saveContract(data)
      .then(async (res: Contract) => {
        // Only save to errand if this is a new contract
        if (isNewContract && res.contractId) {
          await saveContractToErrand(municipalityId, res.contractId, errand!);
        }

        // Convert saved contract back to form data and reset the form
        const savedFormData = isLeaseAgreement(res.type) ? contractToLagenhetsArrende(res) : contractToKopeavtal(res);
        contractForm.reset(savedFormData);
        setExistingContract(savedFormData);

        setIsLoading(undefined);
        props.setUnsaved(false);
        toastMessage(
          getToastOptions({
            message: 'Avtalet sparades',
            status: 'success',
          })
        );
      })
      .catch(() => {
        setIsLoading(undefined);
        toastMessage({
          position: 'bottom',
          closeable: false,
          message: 'Något gick fel när avtalet skulle sparas',
          status: 'error',
        });
      });
  };

  const setErrandIdParameter = () => {
    if (errand) {
      const errandIdExtraParameter = {
        name: 'errandId',
        parameters: {
          errandId: errand.id.toString(),
        },
      };
      let newParams: ExtraParameterGroup[] = [];
      getErrandContract(errand)
        .then((res) => {
          if (res) {
            setExistingContract(res);
            contractForm.setValue('type', res.type);
            contractForm.setValue('leaseType', res.leaseType);
            contractForm.reset(res);
          }
          const oldParams = (res.extraParameters ?? []).filter((p) => p.name !== 'errandId');
          newParams = [...oldParams, errandIdExtraParameter];
        })
        .catch(() => {
          const oldParams = (contractForm.getValues().extraParameters ?? []).filter((p) => p.name !== 'errandId');
          newParams = [...oldParams, errandIdExtraParameter];
          setExistingContract(undefined);
        })
        .finally(() => {
          contractForm.setValue('extraParameters', newParams);
        });
    }
  };

  useEffect(() => {
    setErrandIdParameter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errand]);

  const contractType = contractForm.watch('type') as ContractType;
  useEffect(() => {
    if (contractType && contractType !== ContractType.LEASE_AGREEMENT) {
      contractForm.setValue('leaseType', undefined);
    }
    contractForm.trigger('type');
  }, [contractType, contractForm]);

  // API Validation differs by contract type, so we need to handle type changes
  const handleContractTypeChange = (newType: ContractType) => {
    // Only an Arrende has a subtype (leaseType); clear it right away so no other type keeps one.
    if (newType !== ContractType.LEASE_AGREEMENT) {
      contractForm.setValue('leaseType', undefined);
    }
    if (newType === ContractType.PURCHASE_AGREEMENT) {
      contractForm.setValue('invoicing', undefined);
      contractForm.setValue('generateInvoice', 'false');
    } else {
      if (!contractForm.getValues('invoicing')) {
        contractForm.setValue('invoicing', defaultLagenhetsarrende.invoicing);
      }
      if (!contractForm.getValues('notice')?.terms?.length) {
        contractForm.setValue('notice', defaultLagenhetsarrende.notice);
      }
      if (!contractForm.getValues('extension')) {
        contractForm.setValue('extension', defaultLagenhetsarrende.extension);
      }
      // A type without a recurring fee (no "Löpande avgift") is not billed.
      contractForm.setValue(
        'generateInvoice',
        hasRecurringFee(newType, contractForm.getValues('leaseType')) ? 'true' : 'false'
      );
    }
    contractForm.trigger(['invoicing', 'notice']);
  };

  return (
    <FormProvider {...contractForm}>
      <form
        onChange={() => {
          props.setUnsaved(true);
        }}
        data-cy="casedata-contract-form"
      >
        <div className="w-full py-24 px-32">
          <div className="flex">
            <div className="w-3/4" data-cy="contract-wrapper">
              <div>
                <div className="flex flex-col">
                  <div className="flex flex-row items-center gap-12">
                    <h2 className="text-h2-sm">{contractTypes.find((ct) => ct.key === contractType)?.label}</h2>
                    <CasedataStatusLabelComponent status={contractForm.getValues().status} />
                  </div>
                  <span>{contractForm.getValues().contractId ? `${contractForm.getValues().contractId}` : null}</span>
                </div>
                <p className="py-16">
                  Här fyller du i avtalsuppgifter för ärendet. Kom ihåg att granska uppgifterna noga så att allt är i
                  sin ordning inför signeringen. Notera att vissa uppgifter hämtas automatiskt från de uppgifter som
                  registrerats under ärendeuppgifter.
                </p>
              </div>
              <div className="flex justify-start gap-xl">
                <FormControl id="contractType" className="my-md">
                  <FormLabel>Välj avtalstyp</FormLabel>
                  <Select
                    data-cy="contract-type-select"
                    {...contractForm.register('type', {
                      onChange: (e) => handleContractTypeChange(e.target.value as ContractType),
                    })}
                    disabled={existingContract?.status === Status.ACTIVE}
                  >
                    {contractTypes.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </FormControl>
                {contractForm.getValues().type === ContractType.LEASE_AGREEMENT && (
                  <FormControl id="contractSubType" className="my-md">
                    <FormLabel>Undertyp</FormLabel>
                    <Select
                      data-cy="contract-subtype-select"
                      {...contractForm.register('leaseType')}
                      disabled={existingContract?.status === Status.ACTIVE}
                    >
                      {leaseTypes
                        .filter((lt) => existingContract?.status !== Status.ACTIVE && lt.key !== LeaseType.OTHER_FEE)
                        .map((lt) => (
                          <option key={lt.key} value={lt.key}>
                            {lt.label}
                          </option>
                        ))}
                    </Select>
                  </FormControl>
                )}
              </div>

              {contractForm.getValues().status === Status.DRAFT ? (
                <FormControl id="isDraft" className="my-md">
                  <FormLabel>
                    Status på avtal {loading !== undefined && existingContract === undefined && <Spinner size={4} />}
                  </FormLabel>
                  <Checkbox
                    disabled={loading !== undefined || (errand ? isErrandLocked(errand) : false) || !allowed}
                    checked={true}
                    value={contractForm.getValues().status}
                    onChange={() => {
                      confirm
                        .showConfirmation(
                          'Bekräfta statusändring',
                          'När avtalet inte längre är ett utkast kan du inte redigera något annat än fakturareferens och fakturamottagare. Är du säker?',
                          'Ja',
                          'Nej',
                          'info',
                          'info'
                        )
                        .then((confirmed) => {
                          if (confirmed) {
                            contractForm.setValue('status', Status.ACTIVE);
                            contractForm.trigger().then((valid: boolean) => {
                              if (valid) {
                                onSave(contractForm.getValues());
                              } else {
                                contractForm.setValue('status', Status.DRAFT);
                              }
                            });
                          }
                        });
                    }}
                    indeterminate={false}
                  >
                    Markera som utkast
                  </Checkbox>
                  <p>Avmarkera när allt är klart med avtalet och faktureringen ska börja.</p>
                  {contractForm.formState.isValid === false && (
                    <FormErrorMessage>Avtalet saknar nödvändiga uppgifter.</FormErrorMessage>
                  )}
                </FormControl>
              ) : null}
              <Input type="hidden" readOnly {...contractForm.register('contractId')} />
              <ContractForm
                changeBadgeColor={changeBadgeColor}
                onSave={onSave}
                existingContract={(existingContract as ContractData) || defaultKopeavtal}
                contractStatus={existingContract?.status}
                errandStakeholders={errand?.stakeholders}
                onAddParty={handleAddParty}
                onEditParty={handleEditParty}
                onRemoveParty={handleRemoveParty}
              />
            </div>

            <ContractNavigation contractType={contractType} />
          </div>
        </div>
      </form>
    </FormProvider>
  );
};
