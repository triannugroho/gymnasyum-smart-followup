import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin } from 'lucide-react';

function LocationPicker({
  locationLabel,
  activeLocation,
  locations,
  selectedLocationId,
  onLocationChange,
  allLocationsLabel,
  inactiveLocationLabel,
  isLocationActive,
  includeAllLocations = true,
  disabled = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = (event) => {
      if (!dropdownRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const options = [
    ...(includeAllLocations ? [{ id: '', name: allLocationsLabel }] : []),
    ...locations.map((location) => ({
      id: location.id,
      name: location.displayName || location.name,
      isInactive: location.status === 'inactive',
    })),
  ];

  return (
    <div
      className={`workspace-location-picker${isOpen ? ' is-open' : ''}`}
      ref={dropdownRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className="workspace-sidebar__location workspace-location-picker__trigger"
        aria-label={`${locationLabel}: ${activeLocation}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        title={activeLocation}
        disabled={disabled}
        onClick={() => setIsOpen((previous) => !previous)}
      >
        <span className="workspace-sidebar__location-icon" aria-hidden="true">
          <MapPin size={18} />
          <span
            className={`workspace-sidebar__location-indicator${isLocationActive ? ' is-active' : ''}`}
          />
        </span>
        <span className="workspace-sidebar__location-copy">
          <span>{locationLabel}</span>
          <strong>{activeLocation}</strong>
        </span>
        <ChevronDown
          className="workspace-sidebar__location-chevron"
          size={17}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div
          id={menuId}
          className="workspace-location-picker__menu"
          role="menu"
          aria-label={locationLabel}
        >
          {options.map((option) => {
            const isSelected = String(selectedLocationId ?? '') === String(option.id);
            return (
              <button
                key={option.id || 'all-locations'}
                type="button"
                className={`workspace-location-picker__option${isSelected ? ' is-active' : ''}`}
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  onLocationChange(option.id);
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>
                  {option.name}
                  {option.isInactive ? ` (${inactiveLocationLabel})` : ''}
                </span>
                <span className="workspace-location-picker__indicator" aria-hidden="true">
                  {isSelected && <Check size={16} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default LocationPicker;
