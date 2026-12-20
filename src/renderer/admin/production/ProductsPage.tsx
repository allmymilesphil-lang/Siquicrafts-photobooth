import { useState } from 'react';
import { NEEDS_SETUP_KINDS, PRODUCT_KIND_LABEL, PRODUCT_KINDS, type Product, type ProductInput, type ProductKind } from '@shared/schemas/product';
import { formatPeso } from '@shared/util/money';
import { Alert, Badge, Button, Card, EmptyState, Modal, NumberField, SelectField, Spinner, TextField, useToast } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';

export function ProductsPage() {
  const toast = useToast();
  const list = useApi('products:list', { includeArchived: true });
  const canEdit = useCan('products.manage');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);

  const setStatus = async (p: Product, status: Product['status'], msg: string) => {
    try {
      await api('products:setStatus', { id: p.id, status });
      toast(msg);
      void list.reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const items = list.data ?? [];
  return (
    <>
      <PageHeader
        title="Products and Packages"
        subtitle="What customers can buy at the booth, with your prices in pesos."
        actions={
          canEdit && (
            <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
              Add product
            </Button>
          )
        }
      />
      {!list.data ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState icon="products" title="No products yet" action={canEdit && <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Add product</Button>}>
          Add each product with its price, for example a 2×6 strip or a 4R photo. Without products, customers simply choose a design and you charge at the counter.
        </EmptyState>
      ) : (
        <Card>
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Print size</th>
                <th>Copies</th>
                <th>Price</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                    <div className="field__hint">
                      {PRODUCT_KIND_LABEL[p.kind]}
                      {p.description && ` · ${p.description}`}
                    </div>
                  </td>
                  <td>
                    {p.formatName}
                    {!p.formatEnabled && <div className="field__hint">Size not approved</div>}
                  </td>
                  <td>{p.copies}</td>
                  <td>
                    <strong>{formatPeso(p.priceCentavos)}</strong>
                  </td>
                  <td>
                    {p.status === 'active' ? <Badge tone="palm" dot>On sale</Badge> : p.status === 'inactive' ? <Badge>Off</Badge> : <Badge tone="neutral">Archived</Badge>}
                  </td>
                  <td>
                    {canEdit && (
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                          Edit
                        </Button>
                        {p.status === 'active' && (
                          <Button size="sm" variant="ghost" onClick={() => void setStatus(p, 'inactive', 'Product taken off sale')}>
                            Take off sale
                          </Button>
                        )}
                        {p.status === 'inactive' && (
                          <Button size="sm" variant="ghost" icon="check" onClick={() => void setStatus(p, 'active', 'Product is on sale')} aria-label={`Put ${p.name} on sale`}>
                            Put on sale
                          </Button>
                        )}
                        {p.status !== 'archived' ? (
                          <Button size="sm" variant="ghost" icon="archive" onClick={() => void setStatus(p, 'archived', 'Product archived')}>
                            Archive
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" icon="restore" onClick={() => void setStatus(p, 'inactive', 'Product restored (off sale)')}>
                            Restore
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && (
        <ProductModal
          product={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
    </>
  );
}

function ProductModal({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const formats = useApi('formats:list');
  const [f, setF] = useState<ProductInput>(
    product
      ? { name: product.name, description: product.description, kind: product.kind, formatId: product.formatId, priceCentavos: product.priceCentavos, copies: product.copies }
      : { name: '', description: '', kind: 'strip', formatId: '', priceCentavos: 0, copies: 1 }
  );
  const [price, setPrice] = useState(product ? String(product.priceCentavos / 100) : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const pesos = Number(price.replace(/[₱,\s]/g, ''));
    if (price.trim() === '' || Number.isNaN(pesos)) {
      setErrors({ priceCentavos: 'Enter the price in pesos' });
      return;
    }
    setSaving(true);
    try {
      await api('products:save', { id: product?.id ?? null, input: { ...f, priceCentavos: Math.round(pesos * 100) } });
      toast(product ? 'Product saved' : 'Product added (off sale until you put it on sale)');
      onSaved();
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        toast(e.message, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={product ? 'Edit product' : 'Add product'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            Save product
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="form-grid">
          <TextField label="Product name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} autoFocus placeholder="e.g. 2×6 photo strip" />
          <SelectField
            label="Type"
            value={f.kind}
            onChange={(e) => setF({ ...f, kind: e.target.value as ProductKind })}
            options={PRODUCT_KINDS.map((k) => ({ value: k, label: PRODUCT_KIND_LABEL[k] }))}
          />
          <SelectField
            label="Print size"
            value={f.formatId}
            error={errors.formatId}
            hint="Customers see the designs made for this size."
            onChange={(e) => setF({ ...f, formatId: e.target.value })}
            options={[
              { value: '', label: 'Choose a print size' },
              ...(formats.data ?? []).map((x) => ({ value: x.id, label: `${x.name}${x.enabled ? '' : ' (not approved)'}` }))
            ]}
          />
          <TextField
            label="Price (₱)"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            error={errors.priceCentavos}
            placeholder="e.g. 200"
            hint="Philippine pesos"
          />
          <NumberField label="Copies included" value={f.copies} onValue={(n) => setF({ ...f, copies: n })} min={1} max={10} error={errors.copies} />
          <TextField label="Short description (optional)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} error={errors.description} />
        </div>
        {NEEDS_SETUP_KINDS.includes(f.kind) && (
          <Alert tone="warn">Badges and magnets can only go on sale after their print size has a confirmed test print in Print Manager.</Alert>
        )}
      </div>
    </Modal>
  );
}
