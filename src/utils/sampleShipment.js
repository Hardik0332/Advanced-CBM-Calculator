/**
 * An example shipment for someone opening the app for the first time.
 *
 * Complete enough that every screen has something to show: three products, one that nothing
 * may stand on and one with a part-filled last carton, prices, and a buyer. No freight rates:
 * made-up ones would be offered again on the person's first real shipment.
 */
import { calcCBM } from './calculations';
import { ONE_OFF_PARTY } from './schema';
import { metaFromRaw } from './shipmentStore';

const line = (name, [length, width, height], over) => ({
  name, unit: 'cm', length, width, height, cbmPerShipper: calcCBM(length, width, height, 'cm'), origin: 'India', ...over,
});

export const sampleShipment = () => ({
  name: 'Sample shipment',
  items: [
    line('Coffee beans, 1 kg bags', [60, 40, 30], {
      sku: 'COF-01', packSize: 12, quantity: 150, totalPcs: 1800, grossWeightPerShipper: 12.5, netWeightPerUnit: 1, unitPrice: 6.5,
    }),
    line('Steel brackets', [50, 40, 20], {
      sku: 'BRK-20', packSize: 50, quantity: 60, totalPcs: 2980, grossWeightPerShipper: 19, netWeightPerUnit: 0.36, unitPrice: 0.8,
    }),
    line('Glass lamps', [70, 50, 45], {
      sku: 'LMP-04', packSize: 4, quantity: 20, totalPcs: 80, grossWeightPerShipper: 9, netWeightPerUnit: 1.8, unitPrice: 14, noStack: true,
    }),
  ],
  meta: metaFromRaw({
    poNumber: 'SAMPLE-1', containerType: '20ft', freightMode: 'ocean_fcl', currency: 'USD', invoiceNo: 'SAMPLE',
    portOfLoading: 'Nhava Sheva', portOfDischarge: 'Hamburg', countryOfOrigin: 'India', incoterm: 'FOB',
    consigneeId: ONE_OFF_PARTY,
    oneOffParties: { consignee: { name: 'Example Buyer GmbH', address: 'Example Street 1, Hamburg, Germany' } },
    handling: ['up'],
  }),
});
