import '../assets/styles/shared/ResponsiveCustomerCards.css';

function ResponsiveCustomerCards({
  customers,
  getName,
  getStatusLabel,
  getStatusClass,
  getFields,
  renderActions,
  emptyMessage,
  errorMessage,
  loading,
  loadingMessage,
}) {
  if (loading) {
    return (
      <p className="responsive-customer-cards__message spv-record-list__message">
        {loadingMessage}
      </p>
    );
  }

  if (errorMessage) {
    return (
      <p className="responsive-customer-cards__message spv-record-list__message" role="alert">
        {errorMessage}
      </p>
    );
  }

  if (!customers.length) {
    return (
      <p className="responsive-customer-cards__message spv-record-list__message">
        {emptyMessage}
      </p>
    );
  }

  return (
    <div className="responsive-customer-cards">
      {customers.map((customer, index) => (
        <article
          className="responsive-customer-card spv-record-card"
          key={customer.id ?? customer.phone ?? index}
        >
          <div className="responsive-customer-card__header spv-record-card__header">
            <h3 className="spv-record-card__title">{getName(customer)}</h3>
            <span className={`responsive-customer-card__status spv-record-card__badge ${
              getStatusClass(customer).includes('inactive') ? 'is-danger' : 'is-success'
            }`}>
              {getStatusLabel(customer)}
            </span>
          </div>

          <dl className="responsive-customer-card__fields spv-record-card__fields">
            {getFields(customer).map(({ label, value }) => (
              <div className="responsive-customer-card__field spv-record-card__field" key={label}>
                <dt className="spv-record-card__label">{label}</dt>
                <dd className="spv-record-card__value">{value || '-'}</dd>
              </div>
            ))}
          </dl>

          {typeof renderActions === 'function' && (
            <div className="responsive-customer-card__actions spv-record-card__actions">
              {renderActions(customer)}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

export default ResponsiveCustomerCards;
