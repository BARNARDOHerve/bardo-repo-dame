// The ways to pay, as IremboPay lists them for Rwanda.
// Shared by the page and the server. The browser loads this as a plain script; Node imports
// it for the global it sets. A new one must also be added to the check in schema.sql.
(function (root) {
  const bank = (id, name, where) => ({ id, name, group: 'Banks', where });
  const card = (id, name) => ({ id, name, group: 'Cards' });
  root.DameProviders = [
    { id: 'MTN', name: 'MTN Mobile Money', group: 'Mobile money', mobile: true },
    { id: 'AIRTEL', name: 'Airtel Money', group: 'Mobile money', mobile: true },
    bank('IM', 'I&M Bank', 'I&M branches, agents, the USSD app, Internet Banking or the mobile app'),
    bank('BK', 'Bank of Kigali (BK)', 'BK branches, BK YACU agents, the BK Mobile App or Internet Banking'),
    bank('ECOBANK', 'Ecobank', 'Ecobank branches, agents, the USSD app, Internet Banking or the mobile app'),
    bank('BPR', 'BPR Bank', 'BPR branches, agents, the USSD app, Internet Banking or the mobile app'),
    bank('EQUITY', 'Equity Bank', 'Equity branches, agents, the USSD app, the mobile app or POS'),
    bank('GTBANK', 'GT Bank', 'the GT Bank USSD app'),
    card('MASTERCARD', 'Mastercard'),
    card('VISA', 'Visa card'),
    card('AMEX', 'American Express Card'),
  ];
})(globalThis);
