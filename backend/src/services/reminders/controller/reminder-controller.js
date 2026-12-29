import manualDeliveryEvidence from '../../../utils/delivery-evidence.js';
import DraftGeneratorService from '../services/draft-generator-service.js';
import ReminderRepositories from '../repositories/reminder-repositories.js';
import response from '../../../utils/response.js';

const getReminders = async (req, res, next) => {
  try {
    const reminders = await ReminderRepositories.findAll({
      ...req.validated,
      user: req.user,
    });
    return response.success(res, 'Reminders retrieved successfully', {
      reminders,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const getReminderEvents = async (req, res, next) => {
  try {
    const events = await ReminderRepositories.findEvents(
      req.params.id,
      req.user,
    );
    return response.success(res, 'Reminder history retrieved successfully', {
      events,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const reviewReminder = async (req, res, next) => {
  try {
    const result = await ReminderRepositories.review({
      id: req.params.id,
      ...req.validated,
      assignedTo: req.user.id,
      actorId: req.user.id,
      locationId: req.gymLocationId,
    });
    if (result.notFound) return response.error(res, 'Reminder not found', 404);
    if (result.cancelled) {
      return response.error(
        res,
        'Cancelled reminder cannot be approved or edited',
        409,
      );
    }
    if (result.notSchedulable) {
      return response.error(res, 'Only scheduled reminders can be reviewed', 409);
    }
    if (result.invalidAssignee) {
      return response.error(res, 'Approving SPV must be active at this location', 400);
    }
    return response.success(res, 'Reminder review saved successfully', result);
  } catch (error) {
    next(error);
  }
};

const markReminderSent = async (req, res, next) => {
  try {
    const result = await ReminderRepositories.markSent({
      id: req.params.id,
      actor: req.user,
    });
    if (result.notFound) return response.error(res, 'Reminder not found', 404);
    if (result.forbidden) {
      return response.error(
        res,
        'Only an SPV assigned to this active location can confirm manual delivery',
        403,
      );
    }
    if (result.notApproved) {
      return response.error(res, 'Reminder requires approval before delivery', 409);
    }
    if (result.missingMessage) {
      return response.error(res, 'Reminder message is required', 400);
    }
    if (result.notDue) {
      return response.error(
        res,
        'Reminder cannot be sent before its scheduled time',
        409,
      );
    }
    return response.success(
      res,
      'Manual delivery confirmation recorded; provider delivery is not verified',
      { ...result, deliveryEvidence: manualDeliveryEvidence },
    );
  } catch (error) {
    next(error);
  }
};

const setReminderResponse = async (req, res, next) => {
  try {
    const result = await ReminderRepositories.setResponse({
      id: req.params.id,
      responded: req.path.endsWith('/responded'),
      note: req.validated.note,
      actor: req.user,
    });
    if (result.notFound) return response.error(res, 'Reminder not found', 404);
    if (result.forbidden) {
      return response.error(res, 'Reminder is assigned to another user', 403);
    }
    if (result.notSent) {
      return response.error(
        res,
        'Only sent reminders can be marked as responded or no response',
        409,
      );
    }
    return response.success(res, 'Reminder response status updated', {
      ...result,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const getNotifications = async (req, res, next) => {
  try {
    const notifications = await ReminderRepositories.findNotifications(
      req.user.id,
      req.gymLocationId,
    );
    return response.success(res, 'Notifications retrieved successfully', {
      notifications,
    });
  } catch (error) {
    next(error);
  }
};

const markNotificationRead = async (req, res, next) => {
  try {
    const notification = await ReminderRepositories.markNotificationRead(
      req.params.id,
      req.user.id,
      req.gymLocationId,
    );
    if (!notification) {
      const exists = await ReminderRepositories.findNotificationById(
        req.params.id,
        req.gymLocationId,
      );
      return response.error(
        res,
        exists ? 'Notification belongs to another user' : 'Notification not found',
        exists ? 403 : 404,
      );
    }
    return response.success(res, 'Notification marked as read', {
      notification,
    });
  } catch (error) {
    next(error);
  }
};

const getDraftGeneratorStatus = async (req, res) => {
  const status = await DraftGeneratorService.getDraftGeneratorStatus();
  return response.success(res, 'Draft generator status retrieved', status);
};

const generateReminderDraft = async (req, res, next) => {
  try {
    const target = {
      id: req.params.id,
      locationId: req.gymLocationId,
    };
    const context = await ReminderRepositories.getDraftGenerationContext(target);
    if (context.notFound) return response.error(res, 'Reminder not found', 404);
    if (context.notSchedulable) {
      return response.error(res, 'Only scheduled reminders can receive a draft', 409);
    }
    if (context.alreadyApproved) {
      return response.error(res, 'An approved reminder cannot be regenerated', 409);
    }
    if (context.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (context.noActiveMembership) {
      return response.error(res, 'Active customer membership not found', 409);
    }
    const generated = await DraftGeneratorService.generateReminderDraft(context);
    if (generated.status === 'unavailable') {
      return response.success(res, 'Draft generator is unavailable', generated);
    }
    if (generated.status !== 'generated') {
      const statusCode = generated.code === 'provider_timeout' ? 504 : 502;
      return response.error(
        res,
        'The draft provider could not produce a valid draft',
        statusCode,
        generated.code,
      );
    }

    const saved = await ReminderRepositories.saveGeneratedDraft({
      ...target,
      actorId: req.user.id,
      draft: generated.draft,
      provider: generated.provider,
      model: generated.model,
      promptVersion: generated.promptVersion,
      fallbackReason: generated.fallbackReason || null,
    });
    if (saved.notFound) return response.error(res, 'Reminder not found', 404);
    if (saved.notSchedulable) {
      return response.error(res, 'Only scheduled reminders can receive a draft', 409);
    }
    if (saved.alreadyApproved) {
      return response.error(res, 'An approved reminder cannot be regenerated', 409);
    }
    if (saved.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (saved.noActiveMembership) {
      return response.error(res, 'Active customer membership not found', 409);
    }
    return response.success(res, 'Draft generated and saved for SPV review', {
      ...saved,
      draft: generated.draft,
      provider: generated.provider,
      model: generated.model,
      promptVersion: generated.promptVersion,
    });
  } catch (error) {
    return next(error);
  }
};

export {
  getReminders,
  getReminderEvents,
  reviewReminder,
  markReminderSent,
  setReminderResponse,
  getNotifications,
  markNotificationRead,
  getDraftGeneratorStatus,
  generateReminderDraft,
};
