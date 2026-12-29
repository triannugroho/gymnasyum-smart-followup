const defaultApiUrl = import.meta.env?.DEV
  ? 'http://localhost:3000/api'
  : globalThis.location?.origin
    ? `${globalThis.location.origin}/api`
    : 'http://localhost:3000/api';
const API_URL = import.meta.env?.VITE_API_URL || defaultApiUrl;

let accessTokenInMemory = null;
let tokenRevision = 0;
let activeLocationId = null;

export const getAccessToken = () => accessTokenInMemory;

export const setActiveLocationId = (locationId) => {
  activeLocationId = locationId || null;
};

export const saveTokens = ({ accessToken }) => {
  accessTokenInMemory = accessToken;
  tokenRevision += 1;
};

export const clearTokens = () => {
  accessTokenInMemory = null;
  tokenRevision += 1;
};

const refreshPromises = new Set();
const attendanceOperationKeys = new Map();

const sendIdempotentAttendanceOperation = (
  endpoint,
  payload,
  method = 'PATCH',
  requestIdentity = JSON.stringify([endpoint, payload]),
) => {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('Secure UUID generation is not available in this browser.');
  }

  const operationId = attendanceOperationKeys.get(requestIdentity)
    || globalThis.crypto.randomUUID();
  attendanceOperationKeys.set(requestIdentity, operationId);

  return apiRequest(endpoint, {
    method,
    headers: {
      'Idempotency-Key': operationId,
    },
    body: JSON.stringify(payload),
  }).then((result) => {
    attendanceOperationKeys.delete(requestIdentity);
    return result;
  }).catch((error) => {
    if (error.status && error.status < 500) {
      attendanceOperationKeys.delete(requestIdentity);
    }
    throw error;
  });
};

const getTokenSnapshot = () => ({
  accessToken: getAccessToken(),
  revision: tokenRevision,
});

const matchesTokenSnapshot = (snapshot) => (
  getAccessToken() === snapshot.accessToken
  && tokenRevision === snapshot.revision
);

const clearTokensIfUnchanged = (snapshot) => {
  if (matchesTokenSnapshot(snapshot)) clearTokens();
};

const hasStoredSession = () => Boolean(getAccessToken());

const performTokenRefresh = async (tokenSnapshot) => {
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });

    const result = await response.json();
    const accessToken = result?.data?.accessToken;
    const validResponse = response.ok
      && result?.status === 'success'
      && typeof accessToken === 'string';

    if (!validResponse) {
      if (!matchesTokenSnapshot(tokenSnapshot)) return hasStoredSession();
      clearTokens();
      return false;
    }

    if (!matchesTokenSnapshot(tokenSnapshot)) return hasStoredSession();

    saveTokens({ accessToken });
    return true;
  } catch {
    if (!matchesTokenSnapshot(tokenSnapshot)) return hasStoredSession();
    clearTokens();
    return false;
  }
};

const refreshAccessToken = () => {
  const tokenSnapshot = getTokenSnapshot();
  const existingRefresh = [...refreshPromises].find(({ snapshot }) => (
    snapshot.revision === tokenSnapshot.revision
  ));

  if (existingRefresh) return existingRefresh.promise;

  let refreshEntry;
  const promise = performTokenRefresh(tokenSnapshot).finally(() => {
    refreshPromises.delete(refreshEntry);
  });
  refreshEntry = { snapshot: tokenSnapshot, promise };
  refreshPromises.add(refreshEntry);
  return promise;
};

const sessionExpiredError = () =>
  new Error('Sesi berakhir. Silakan login kembali.');

const retryAfterUnauthorized = async (request, tokenSnapshot) => {
  const currentSnapshot = getTokenSnapshot();
  const sessionChanged = currentSnapshot.revision !== tokenSnapshot.revision;
  const refreshed = sessionChanged
    ? Boolean(currentSnapshot.accessToken)
    : await refreshAccessToken();

  if (!refreshed) throw sessionExpiredError();

  const retryTokenSnapshot = getTokenSnapshot();
  try {
    return await request();
  } catch (error) {
    if (error.status === 401) clearTokensIfUnchanged(retryTokenSnapshot);
    throw error;
  }
};

export const apiRequest = async (endpoint, options = {}, retry = true) => {
  const headers = { ...options.headers };
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  if (isFormData) {
    delete headers['Content-Type'];
    delete headers['content-type'];
  } else if (!headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = 'application/json';
  }

  const tokenSnapshot = getTokenSnapshot();
  const accessToken = tokenSnapshot.accessToken;

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (activeLocationId) {
    headers['X-Gym-Location-Id'] = activeLocationId;
  }

  let response;

  try {
    response = await fetch(`${API_URL}${endpoint}`, {
      ...options,
      credentials: 'include',
      headers,
    });
  } catch (error) {
    throw new Error(
      'Tidak dapat terhubung ke server. Periksa koneksi backend.',
      { cause: error },
    );
  }

  if (response.status === 401 && retry && endpoint !== '/auth/refresh') {
    return retryAfterUnauthorized(
      () => apiRequest(endpoint, options, false),
      tokenSnapshot,
    );
  }

  const result = await response.json();

  if (!response.ok || result.status !== 'success') {
    const error = new Error(
      result.message || 'Terjadi kesalahan pada server.',
    );
    error.status = response.status;
    error.code = result.code;
    throw error;
  }

  return result.data;
};

const authenticate = async (endpoint, credentials) => {
  const data = await apiRequest(endpoint, {
    method: 'POST',
    body: JSON.stringify(credentials),
  }, false);

  if (typeof data?.accessToken !== 'string' || !data.accessToken) {
    throw new Error('Respons login tidak berisi access token yang valid.');
  }
  saveTokens({ accessToken: data.accessToken });

  return data.user;
};

export const loginRequest = (credentials) =>
  authenticate('/auth/login', credentials);

export const customerLoginRequest = (credentials) =>
  authenticate('/auth/customer/login', credentials);

export const registerCustomer = (customerData) =>
  apiRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify(customerData),
  }, false);

export const getCurrentUser = () =>
  apiRequest('/auth/me');

export const getCustomerPortalDashboard = () =>
  apiRequest('/customers/me/dashboard');

export const getCustomerPortalMemberships = () =>
  apiRequest('/customers/me/memberships');

export const updateCustomerPortalMembershipContactPermission = (
  id,
  contactPermission,
) => apiRequest(
  `/customers/me/memberships/${encodeURIComponent(id)}/contact-permission`,
  {
    method: 'PATCH',
    body: JSON.stringify({ contact_permission: contactPermission }),
  },
);

export const getCustomerPortalMembershipOptions = (locationId) => {
  const query = new URLSearchParams({ location_id: locationId }).toString();
  return apiRequest(`/customers/me/membership-options?${query}`);
};

export const createCustomerPortalMembershipRequest = (selection) =>
  apiRequest('/customers/me/membership-requests', {
    method: 'POST',
    body: JSON.stringify(selection),
  });

export const cancelCustomerPortalMembershipRequest = (id) =>
  apiRequest(
    `/customers/me/membership-requests/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' },
  );

export const getCustomerPortalSchedules = () =>
  apiRequest('/customers/me/schedules');

export const getCustomerMembershipRequests = () =>
  apiRequest('/customers/membership-requests');

export const approveCustomerMembershipRequest = (id) =>
  apiRequest(
    `/customers/membership-requests/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
  );

export const rejectCustomerMembershipRequest = (id) =>
  apiRequest(
    `/customers/membership-requests/${encodeURIComponent(id)}/reject`,
    { method: 'POST' },
  );

export const logoutRequest = async () => {
  try {
    if (getAccessToken()) {
      await apiRequest('/auth/logout', {
        method: 'POST',
      }, false);
    }
  } finally {
    clearTokens();
  }
};

export const getUsers = () =>
  apiRequest('/users');

export const getCustomerAccounts = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/users/customer-accounts${query ? `?${query}` : ''}`);
};

export const updateCustomerAccountLocation = (id, gymLocationId) =>
  apiRequest(
    `/users/customer-accounts/${encodeURIComponent(id)}/location`,
    {
      method: 'PATCH',
      body: JSON.stringify({ gym_location_id: gymLocationId }),
    },
  );

export const updateCustomerAccountStatus = (id, isActive) =>
  apiRequest(
    `/users/customer-accounts/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    },
  );

export const deleteCustomerAccount = (id) =>
  apiRequest(`/users/customer-accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

export const deleteOwnCustomerAccount = () =>
  apiRequest('/users/me/customer-account', { method: 'DELETE' });

export const getGymLocations = () =>
  apiRequest('/gym-locations');

export const getActiveGymLocations = () =>
  apiRequest('/gym-locations/active', {}, false);

export const createGymLocation = (name) =>
  apiRequest('/gym-locations', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });

export const updateGymLocation = (id, location) =>
  apiRequest(`/gym-locations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(location),
  });

export const getLocationMasterData = (id, includeArchived = false) => {
  const query = includeArchived ? '?include_archived=true' : '';
  return apiRequest(
    `/gym-locations/${encodeURIComponent(id)}/master-data${query}`,
  );
};

export const updateLocationMasterData = (id, masterData) =>
  apiRequest(`/gym-locations/${encodeURIComponent(id)}/master-data`, {
    method: 'PUT',
    body: JSON.stringify(masterData),
  });

export const createScheduleMaster = (resource, masterData) =>
  apiRequest(`/schedule-masters/${encodeURIComponent(resource)}`, {
    method: 'POST',
    body: JSON.stringify(masterData),
  });

export const updateScheduleMaster = (resource, id, masterData) =>
  apiRequest(
    `/schedule-masters/${encodeURIComponent(resource)}/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(masterData),
    },
  );

export const deleteScheduleMaster = (resource, id) =>
  apiRequest(
    `/schedule-masters/${encodeURIComponent(resource)}/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );

export const archiveScheduleMaster = (resource, id) =>
  apiRequest(
    `/schedule-masters/${encodeURIComponent(resource)}/${encodeURIComponent(id)}/archive`,
    { method: 'PATCH' },
  );

export const restoreScheduleMaster = (resource, id) =>
  apiRequest(
    `/schedule-masters/${encodeURIComponent(resource)}/${encodeURIComponent(id)}/restore`,
    { method: 'PATCH' },
  );

export const getPendingLocationMappings = () =>
  apiRequest('/gym-locations/pending-mappings');

export const mapMembershipGroupToLocation = (mapping) =>
  apiRequest('/gym-locations/memberships/bulk-mapping', {
    method: 'POST',
    body: JSON.stringify(mapping),
  });

export const mapScheduleToLocation = (locationId, scheduleId) =>
  apiRequest(
    `/gym-locations/${encodeURIComponent(locationId)}/schedules/${encodeURIComponent(scheduleId)}/mapping`,
    { method: 'PATCH' },
  );

export const mapMembershipPackageToLocation = (
  locationId,
  membershipId,
  packageId,
) =>
  apiRequest(
    `/gym-locations/${encodeURIComponent(locationId)}/memberships/${encodeURIComponent(membershipId)}/package-mapping`,
    {
      method: 'PATCH',
      body: JSON.stringify({ packageId }),
    },
  );

export const mapMembershipToLocation = (locationId, membershipId) =>
  apiRequest(
    `/gym-locations/${encodeURIComponent(locationId)}/memberships/${encodeURIComponent(membershipId)}/location-mapping`,
    { method: 'PATCH' },
  );

export const updateOwnProfile = (profile) =>
  apiRequest('/users/me', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });

export const changeOwnPassword = (passwords) =>
  apiRequest('/users/me/password', {
    method: 'PATCH',
    body: JSON.stringify(passwords),
  });

export const uploadOwnProfilePhoto = (file) => {
  const formData = new FormData();
  formData.append('photo', file);

  return apiRequest('/users/me/photo', {
    method: 'POST',
    body: formData,
  });
};

const getAuthenticatedBlob = async (endpoint, retry = true) => {
  const headers = {};
  const tokenSnapshot = getTokenSnapshot();
  const accessToken = tokenSnapshot.accessToken;
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (activeLocationId) {
    headers['X-Gym-Location-Id'] = activeLocationId;
  }

  let response;
  try {
    response = await fetch(`${API_URL}${endpoint}`, {
      credentials: 'include',
      headers,
    });
  } catch (error) {
    throw new Error(
      'Tidak dapat terhubung ke server. Periksa koneksi backend.',
      { cause: error },
    );
  }

  if (response.status === 401 && retry) {
    return retryAfterUnauthorized(
      () => getAuthenticatedBlob(endpoint, false),
      tokenSnapshot,
    );
  }

  if (response.status === 404) return null;
  if (!response.ok) {
    const result = await response.json();
    const error = new Error(result.message || 'Foto profil gagal dimuat.');
    error.status = response.status;
    throw error;
  }

  return response.blob();
};

export const getOwnProfilePhoto = () =>
  getAuthenticatedBlob('/users/me/photo');

export const getUserProfilePhoto = (userId) =>
  getAuthenticatedBlob(`/users/${encodeURIComponent(userId)}/photo`);

export const deleteOwnProfilePhoto = () =>
  apiRequest('/users/me/photo', { method: 'DELETE' });

export const createUser = (userData) =>
  apiRequest('/users', {
    method: 'POST',
    body: JSON.stringify(userData),
  });

export const updateUser = (id, userData) =>
  apiRequest(`/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(userData),
  });

export const deleteUser = (id) =>
  apiRequest(`/users/${id}`, {
    method: 'DELETE',
  });

// CUSTOMER API

export const getCustomers = (params = {}) => {
  const query = new URLSearchParams(params).toString();

  return apiRequest(`/customers${query ? `?${query}` : ''}`);
};

export const getAllCustomers = async (params = {}) => {
  const firstPage = await getCustomers({
    ...params,
    page: '1',
    limit: '100',
  });
  const pages = Array.from(
    { length: Math.max(0, firstPage.pagination.totalPages - 1) },
    (_, index) => String(index + 2),
  );
  const remainingPages = await Promise.all(
    pages.map((page) => getCustomers({ ...params, page, limit: '100' })),
  );

  return {
    ...firstPage,
    customers: [
      ...(firstPage.customers || []),
      ...remainingPages.flatMap((page) => page.customers || []),
    ],
  };
};

export const getCustomerById = (id) =>
  apiRequest(`/customers/${id}`);

export const createCustomer = (customerData) =>
  apiRequest('/customers', {
    method: 'POST',
    body: JSON.stringify(customerData),
  });

export const updateCustomer = (id, customerData) =>
  apiRequest(`/customers/${id}`, {
    method: 'PUT',
    body: JSON.stringify(customerData),
  });

export const deactivateCustomer = (id) =>
  apiRequest(`/customers/${id}/deactivate`, {
    method: 'PATCH',
  });

// FOLLOW-UP API

export const getFollowUps = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/followups${query ? `?${query}` : ''}`);
};

export const getFollowUpDashboard = () =>
  apiRequest('/followups/dashboard');

export const confirmFollowUpReply = (customerId) =>
  apiRequest(`/followups/${customerId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'completed', confirmReply: true }),
  });

export const confirmFollowUpSent = (
  followupId,
  message,
  messagePurpose,
  recommendationId,
) => {
  const endpoint = followupId
    ? `/followups/${followupId}/confirm-sent`
    : recommendationId
      ? `/followups/recommendations/${recommendationId}/confirm-sent`
      : null;
  if (!endpoint) throw new Error('Follow-up or recommendation ID is required');

  return apiRequest(endpoint, {
    method: 'POST',
    body: JSON.stringify({ message, messagePurpose }),
  });
};

export const getFollowUpHistory = (customerId) =>
  apiRequest(`/followups/${customerId}/history`);

export const getFollowUpSentMessages = () =>
  apiRequest('/followups/sent-messages');

export const createFollowUpActivity = (customerId, activity) =>
  apiRequest(`/followups/${customerId}/activities`, {
    method: 'POST',
    body: JSON.stringify(activity),
  });

export const createFollowUpProgress = (customerId, progress) =>
  apiRequest(`/followups/${customerId}/progress`, {
    method: 'POST',
    body: JSON.stringify(progress),
  });

export const getFollowUpRecommendations = () =>
  apiRequest('/followups/recommendations');

export const assignFollowUpStaff = ({
  followupId,
  recommendationId,
  assignedTo,
}) =>
  apiRequest('/followups/assignments', {
    method: 'POST',
    body: JSON.stringify({
      ...(followupId ? { followup_id: followupId } : {}),
      ...(recommendationId ? { recommendation_id: recommendationId } : {}),
      assigned_to: assignedTo,
    }),
  });

export const getFollowupDraftStatus = () =>
  apiRequest('/followups/draft-status');
export const generateFollowUpRecommendationDraft = (id, options = {}) =>
  apiRequest(`/followups/recommendations/${id}/generate-draft`, {
    method: 'POST',
    body: JSON.stringify(options),
  });
export const generateFollowUpTaskDraft = (id, options = {}) =>
  apiRequest(`/followups/${id}/generate-draft`, {
    method: 'POST',
    body: JSON.stringify(options),
  });
export const approveFollowUpRecommendation = (id, payload) =>
  apiRequest(`/followups/recommendations/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const dismissFollowUpRecommendation = (id, note = '') =>
  apiRequest(`/followups/recommendations/${id}/dismiss`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  });

// ATTENDANCE API

export const getAttendances = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/attendances${query ? `?${query}` : ''}`);
};

export const createAttendance = (attendance) => {
  const requestIdentity = JSON.stringify([
    String(attendance.schedule_id).toLowerCase(),
    String(attendance.customer_id).toLowerCase(),
  ]);
  return sendIdempotentAttendanceOperation(
    '/attendances',
    attendance,
    'POST',
    requestIdentity,
  );
};

export const changeAttendanceStatus = (id, status) => {
  const endpoint = `/attendances/${encodeURIComponent(id)}/status`;
  return sendIdempotentAttendanceOperation(endpoint, { status });
};

export const correctAttendance = (id, correction) => {
  const endpoint = `/attendances/${encodeURIComponent(id)}/correction`;
  return sendIdempotentAttendanceOperation(endpoint, correction);
};

export const updateAttendanceNotes = (id, notes) =>
  apiRequest(`/attendances/${id}/notes`, {
    method: 'PATCH',
    body: JSON.stringify({ notes }),
  });

// SCHEDULE API

export const getSchedules = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/schedules${query ? `?${query}` : ''}`);
};

export const getScheduleById = (id) =>
  apiRequest(`/schedules/${id}`);

export const createSchedule = (schedule) =>
  apiRequest('/schedules', {
    method: 'POST',
    body: JSON.stringify(schedule),
  });

export const updateSchedule = (id, schedule) =>
  apiRequest(`/schedules/${id}`, {
    method: 'PUT',
    body: JSON.stringify(schedule),
  });

export const deleteSchedule = (id) =>
  apiRequest(`/schedules/${id}`, {
    method: 'DELETE',
  });

export const getScheduleMasterData = () =>
  apiRequest('/schedule-masters');

// REMINDER AND REPORT API

export const getReminders = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/reminders${query ? `?${query}` : ''}`);
};

export const getReminderDraftStatus = () =>
  apiRequest('/reminders/draft-status');

export const generateReminderDraft = (id) =>
  apiRequest(`/reminders/${id}/generate-draft`, {
    method: 'POST',
    body: JSON.stringify({}),
  });

export const reviewReminder = (id, payload) =>
  apiRequest(`/reminders/${id}/review`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });

export const markReminderSent = (id) =>
  apiRequest(`/reminders/${id}/send`, { method: 'POST' });

export const setReminderResponse = (id, responded, note = '') =>
  apiRequest(`/reminders/${id}/${responded ? 'responded' : 'no-response'}`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  });

export const getReminderHistory = (id) =>
  apiRequest(`/reminders/${id}/history`);

export const getStaffNotifications = () =>
  apiRequest('/reminders/notifications');

export const markStaffNotificationRead = (id) =>
  apiRequest(`/reminders/notifications/${id}/read`, { method: 'PATCH' });

export const getReports = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiRequest(`/reports${query ? `?${query}` : ''}`);
};

export const getAdminDashboard = (locationId) => {
  const query = locationId
    ? `?${new URLSearchParams({ locationId }).toString()}`
    : '';
  return apiRequest(`/reports/admin-dashboard${query}`);
};