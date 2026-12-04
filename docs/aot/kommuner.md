# AoT: två kommuner i samma drake

Alkohol- och tobaksenheten i Sundsvall handlägger tillstånd i två kommuner: Sundsvall (2281) och Timrå (2262).
Ärendet ligger alltid under `municipalityId` 2281 och namespace `AOT`; vilken kommun serveringsstället eller
försäljningsstället ligger i står i ärendeparametern `premisesMunicipalityId` (visningsnamn "Kommun"), som
katla-aot skriver och pw-alkt validerar mot just de två koderna.

Draken läser parametern på ett ställe, `premisesMunicipalityOf` i `support-errand-service.ts`.

## Två sätt att bära kommunen, båda avsiktliga

| Sätt | Hur | Vad som använder det |
| --- | --- | --- |
| En mallkopia per kommun | Templating har samma identifierare under flera kommuner och väljer kopian på kommunen i URL:en. Kopian bär kommunens logga, kontaktuppgifter och avvikande text. | Bevisen, beslutsunderlagen, tillsynsprotokollen, ansökans PDF |
| En mall för alla kommuner | Samma kopia renderas alltid i drakens egen kommun, och myndigheten reser som parametrar. | Åtgärdsärendets två brev, remisserna och Skatteverksbegärandena |

Valet är inte historiskt slarv utan följer av vem handlingen tillhör:

- **Beviset är kommunens egen handling.** Det utfärdas i tillståndets kommun, med den kommunens sidhuvud.
  Därför renderas det ur den kommunens kopia. pw-alkt gör likadant för det utfärdade beviset
  (`AssetService`), underlaget (`DecisionBasisService`), protokollet (`InspectionProtocolService`) och
  ansökans PDF (`SubmissionPdfService`), alla mot `toPremisesMunicipalityId(errand)`.
- **Remissen är enhetens egen fråga.** Enheten frågar i eget namn oavsett vilken kommun tillståndet gäller,
  så avsändaren (`REQUESTER` i `support-statement-template-service.ts`) är alltid Sundsvalls enhet och
  kommunen tillståndet gäller följer med som parameter. Templating har kopior av remisserna per kommun;
  de lämnas avsiktligt oanvända.
- **Åtgärdsbreven** namnger myndigheten beslutet tillhör, inte enheten som skrev det, men gör det med
  parametrar (`DECISION_AUTHORITY_OF_MUNICIPALITY` i `support-decision-parameters-service.ts`). Ett Timråbrev
  säger alltså Timrå trots att det renderas i 2281. Det är en medveten avvikelse från bevisen, inte en glömska.

## Hur Draken skickar kommunen

`template.controller.ts` tar ett frivilligt `municipalityId` i renderingsanropets body, validerar det mot
`MUNICIPALITY_ID` plus de kommuner enheten handlägger och avvisar allt annat med 400. Listan är 2281 och 2262
inbyggd i AoT-draken, så en miljö som inte säger något renderar ändå Timråkopiorna; `HANDLED_MUNICIPALITY_IDS`
i env skriver över listan om den någon gång behöver ändras. Varje annan drake har ingen lista alls och beter
sig därför exakt som förut. Fältet går aldrig vidare till Templating, det är bara URL:en som ändras, och de två
rutter som renderar en inskickad mall i stället för en lagrad släpper det.

En kommun som saknar kopia av mallen svarar 404, och då renderas mallen i drakens egen kommun i stället, utan
felmeddelande till handläggaren. Det loggas som en varning, eftersom det betyder att en handling kan ha fått
Sundsvalls sidhuvud i ett Timråärende.

Frontend skickar värdet via `documentMunicipalityOf(errand.parameters)`, som ger `undefined` för ett ärende
utan kommunparameter. De äldsta ärendena saknar parametern och var alla Sundsvalls egna.

## Luckan i Templating (läget 2026-12-02)

Kopior finns under 2262 för bevisen, de tre beslutsunderlagen för tillstånd och remisserna. De saknas för
`action-errand-decision-basis`, `aot-external-inspection-protocol`, `aot-internal-inspection-protocol`,
`action-errand-decision`, `action-errand-closed`, `serving-permit-legal-basis`, `tobacco-sales-legal-basis`
och `alkt.form-pdf`.

Tre av dem renderar pw-alkt redan mot 2262, så ett Timråärende lämnar incidents i processen i dag:
protokollen och `alkt.form-pdf`. Det är en brist i Templating och inte i Draken, och den är anmäld till
pw-utvecklaren. Draken klarar luckan genom fallbacken ovan.

Versionsantalen skiljer sig också: 2281 ligger före 2262 på bevisens och underlagens mallar. En parameter
som bara finns i den nyare kopian renderas tyst som blank i den äldre, vilket är att vänta för
`categoryCode` i `serving-permit-certificate` tills Timråkopian är uppdaterad.
