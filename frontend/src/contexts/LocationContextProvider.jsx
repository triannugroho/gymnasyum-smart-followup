import LocationContext from './LocationContext.js';

function LocationContextProvider({ value, children }) {
  return (
    <LocationContext.Provider value={value}>
      {children}
    </LocationContext.Provider>
  );
}

export default LocationContextProvider;
