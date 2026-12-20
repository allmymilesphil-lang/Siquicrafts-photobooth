import { Badge, Card } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { PageHeader } from '../AdminLayout';
import type { NavItem } from '../nav';

/** Honest placeholder for sections scheduled in later phases. No fake controls. */
export function PlannedPage({ item }: { item: NavItem }) {
  return (
    <>
      <PageHeader title={item.label} subtitle={item.summary} actions={<Badge tone="sunset">Planned for Phase {item.phase}</Badge>} />
      <Card className="planned">
        <div className="planned__icon">
          <Icon name={item.icon} size={34} />
        </div>
        <div>
          <h2 className="planned__title">Not built yet</h2>
          <p className="page-sub">
            This section is part of the roadmap and is not functional in this version. The database and architecture are already prepared for it.
          </p>
          {item.planned && (
            <ul className="planned__list">
              {item.planned.map((p) => (
                <li key={p}>
                  <Icon name="check" size={16} /> {p}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </>
  );
}
