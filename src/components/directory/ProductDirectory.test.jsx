import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ProductDirectory from './ProductDirectory';

const product = (id, name) => ({
  id, name, icon: '📦', length: 40, width: 30, height: 20, unit: 'cm',
  packSize: 10, netWeightPerUnit: 0.5, grossWeightPerShipper: 6,
});
const products = [product('a', 'Bandage'), product('b', 'Gloves')];

const render = (activeProductId = null) =>
  renderToStaticMarkup(
    <ProductDirectory products={products} filteredProducts={products} productSearch="" activeProductId={activeProductId} />
  );

describe('ProductDirectory keyboard access', () => {
  it('puts every product in the tab order', () => {
    expect(render().match(/role="button" tabindex="0"/g)).toHaveLength(products.length);
  });

  it('says which product is open', () => {
    expect(render().match(/aria-expanded="true"/g)).toBeNull();
    expect(render('b').match(/aria-expanded="true"/g)).toHaveLength(1);
  });

  it('names the search box', () => {
    expect(render()).toContain('aria-label="Search products"');
  });
});
