/**
 * Every student-related endpoint of the backend, and the screen that exercises it. API calls take
 * one of these keys, so an endpoint missing from this list doesn't compile.
 * Details: STUDENT_API_ENDPOINTS.md.
 */
export const ENDPOINTS = {
  'POST /auth/register': { group: 'Sign-in', title: 'Sign up as a student', where: 'Create account', to: '/register' },
  'POST /auth/sign-in': { group: 'Sign-in', title: 'Sign in', where: 'Sign in', to: '/sign-in' },
  'POST /auth/refresh': { group: 'Sign-in', title: 'Get a new access token', where: 'Account (also automatic)', to: '/account' },
  'POST /auth/sign-out': { group: 'Sign-in', title: 'Sign out of this device', where: 'Account', to: '/account' },
  'GET /auth/me': { group: 'Sign-in', title: 'Get your account', where: 'Account', to: '/account' },
  'POST /auth/password/forgot': { group: 'Sign-in', title: 'Ask for a password reset email', where: 'Forgot password', to: '/forgot-password' },
  'POST /auth/password/reset': { group: 'Sign-in', title: 'Set a new password from the emailed link', where: 'Reset password', to: '/reset-password' },
  'POST /auth/password/change': { group: 'Sign-in', title: 'Change your password', where: 'Account', to: '/account' },

  'POST /conversations': { group: 'Assistant', title: 'Start a conversation', where: 'Assistant, first message', to: '/' },
  'GET /conversations': { group: 'Assistant', title: 'List your conversations', where: 'Conversations', to: '/conversations' },
  'GET /conversations/:id/messages': { group: 'Assistant', title: "Read a conversation's messages", where: 'Open a conversation', to: '/conversations' },
  'POST /conversations/:id/messages': { group: 'Assistant', title: 'Send the assistant a message', where: 'Assistant', to: '/' },
  'POST /conversations/:id/consent': { group: 'Assistant', title: "Answer the assistant's offer to share", where: 'Assistant, when it suggests a service', to: '/' },

  'POST /requests': { group: 'Requests', title: 'Ask for help', where: 'New request', to: '/requests/new' },
  'GET /requests': { group: 'Requests', title: 'List your requests', where: 'Requests', to: '/requests' },
  'GET /requests/:ref': { group: 'Requests', title: 'Get one of your requests', where: 'Open a request', to: '/requests' },
  'POST /requests/:ref/withdraw': { group: 'Requests', title: 'Withdraw a request', where: 'Open a request', to: '/requests' },
  'POST /requests/:ref/close': { group: 'Requests', title: 'Close a resolved request', where: 'Open a resolved request', to: '/requests' },
  'POST /requests/:ref/referrals/:referralId/consent': { group: 'Requests', title: 'Agree to share with a provider', where: 'Request, Services', to: '/requests' },
  'POST /requests/:ref/referrals/:referralId/decline-consent': { group: 'Requests', title: 'Refuse to share with a provider', where: 'Request, Services', to: '/requests' },
  'POST /requests/:ref/consents/:consentId/revoke': { group: 'Requests', title: 'Take back a consent', where: 'Request, Services', to: '/requests' },
  'GET /requests/:ref/referrals/:referralId/messages': { group: 'Requests', title: 'Read the messages with a provider', where: 'Request, Services', to: '/requests' },
  'POST /requests/:ref/referrals/:referralId/messages': { group: 'Requests', title: 'Send a message to a provider', where: 'Request, Services', to: '/requests' },

  'POST /requests/:ref/attachments/upload-url': { group: 'Files', title: 'Start uploading a file', where: 'Request, Files', to: '/requests' },
  'POST /requests/:ref/attachments/:id/confirm': { group: 'Files', title: 'Finish uploading a file', where: 'Request, Files', to: '/requests' },
  'GET /requests/:ref/attachments': { group: 'Files', title: "List a request's files", where: 'Request, Files', to: '/requests' },
  'GET /requests/:ref/attachments/:id/download-url': { group: 'Files', title: 'Get a download link', where: 'Request, Files', to: '/requests' },
  'DELETE /requests/:ref/attachments/:id': { group: 'Files', title: 'Delete a file', where: 'Request, Files', to: '/requests' },

  'GET /categories': { group: 'Services', title: 'List the help categories', where: 'Services and New request', to: '/services' },
  'GET /providers': { group: 'Services', title: 'Search the provider directory', where: 'Services', to: '/services' },
  'GET /providers/:id': { group: 'Services', title: 'Get a provider', where: 'Open a service', to: '/services' },

  'GET /notifications': { group: 'Notifications', title: 'List your notifications', where: 'Notifications', to: '/notifications' },
  'GET /notifications/unread-count': { group: 'Notifications', title: 'Count your unread notifications', where: 'Badge in the top bar', to: '/notifications' },
  'GET /notifications/stream': { group: 'Notifications', title: 'Receive notifications live', where: 'Connected while signed in', to: '/notifications' },
  'GET /notifications/preferences': { group: 'Notifications', title: 'Get your preferences', where: 'Notifications, Preferences', to: '/notifications?tab=preferences' },
  'PUT /notifications/preferences': { group: 'Notifications', title: 'Set your preferences', where: 'Notifications, Preferences', to: '/notifications?tab=preferences' },
  'POST /notifications/read-all': { group: 'Notifications', title: 'Mark every notification as read', where: 'Notifications', to: '/notifications' },
  'POST /notifications/:id/read': { group: 'Notifications', title: 'Mark a notification as read', where: 'Notifications', to: '/notifications' },

  'GET /me/whatsapp': { group: 'WhatsApp', title: 'Check whether your WhatsApp is linked', where: 'Account', to: '/account' },
  'POST /me/whatsapp/link-code': { group: 'WhatsApp', title: 'Get a code to link your WhatsApp', where: 'Account', to: '/account' },
  'DELETE /me/whatsapp': { group: 'WhatsApp', title: 'Unlink your WhatsApp number', where: 'Account', to: '/account' },

  'GET /admin/users': { group: 'Student records (admin)', title: 'List student accounts', where: 'Student records', to: '/students' },
  'GET /admin/users/:id': { group: 'Student records (admin)', title: 'Get a student account', where: 'Open a student', to: '/students' },
  'PATCH /admin/users/:id': { group: 'Student records (admin)', title: 'Rename, disable or enable a student', where: 'Open a student', to: '/students' },

  'GET /health': { group: 'Server', title: 'Check the app is running', where: 'Overview', to: '/overview' },
  'GET /ready': { group: 'Server', title: 'Check the app can serve requests', where: 'Overview', to: '/overview' },
} as const;

export type Endpoint = keyof typeof ENDPOINTS;

/** The probes live at the server root, outside /api/v1. */
export const isProbe = (endpoint: Endpoint) => endpoint === 'GET /health' || endpoint === 'GET /ready';
