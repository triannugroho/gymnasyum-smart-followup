import { createContext, useContext } from 'react';

const LocationContext = createContext(null);

export const useLocationContext = () => useContext(LocationContext);

export default LocationContext;
