import manualDeliveryEvidence from '../../../utils/delivery-evidence.js';
import FollowupRepositories from '../repositories/followup-repositories.js';
import { followupContactPolicy } from '../policies/followup-send-policy.js';
import RecommendationRepositories from '../repositories/recommendation-repositories.js';
import PriorityClassificationService from '../services/priority-classification-service.js';
import DraftGeneratorService from '../../reminders/services/draft-generator-service.js';
import response from '../../../utils/response.js';

const getFollowups = async (req, res, next) => {
  try {
    const followUps = await FollowupRepositories.findAll({
      ...req.validated,
      user: req.user,
    });
    return response.success(res, 'Follow-ups retrieved successfully', {
      followUps,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const getFollowupDashboard = async (req, res, next) => {
  try {
    const dashboard = await FollowupRepositories.findDashboard(req.user);
    return response.success(res, 'Follow-up dashboard retrieved successfully', {
      ...dashboard,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const getFollowupHistory = async (req, res, next) => {
  try {
    const events = await FollowupRepositories.findHistory(
      req.params.customerId,
      req.user,
    );
    return response.success(res, 'Follow-up history retrieved successfully', {
      events,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

const getFollowupSentMessages = async (req, res, next) => {
  try {
    const sentMessages = await FollowupRepositories.findSentMessages(req.user);
    return response.success(
      res,
      'Manual follow-up confirmation history retrieved',
      {
        sentMessages,
        deliveryEvidence: manualDeliveryEvidence,
      },
    );
  } catch (error) {
    next(error);
  }
};

const assignFollowup = async (req, res, next) => {
  try {
    const {
      followup_id: followupId,
      recommendation_id: recommendationId,
      assigned_to: assignedTo,
    } = req.validated;
    const result = recommendationId
      ? await RecommendationRepositories.assignPendingRecommendation({
        id: recommendationId,
        assignedTo,
        actorId: req.user.id,
        locationId: req.gymLocationId,
      })
      : await FollowupRepositories.assignStaffToFollowup({
        followupId,
        assignedTo,
        actor: req.user,
      });

    if (result.notFound) {
      return response.error(res, 'Follow-up or recommendation not found in your branch', 404);
    }
    if (result.invalidAssignee) {
      return response.error(
        res,
        'Assignee must be an active Staff account in your branch',
        400,
      );
    }
    if (result.inactiveCustomer) {
      return response.error(res, 'Customer is inactive', 409);
    }
    if (result.invalidStatus) {
      return response.error(res, 'Follow-up status does not allow reassignment', 409);
    }
    if (result.invalidRecommendation) {
      return response.error(
        res,
        'Pending recommendations cannot be treated as approved follow-up tasks',
        409,
      );
    }

    return response.success(res, 'Follow-up assignment saved successfully', result);
  } catch (error) {
    next(error);
  }
};

const updateFollowupStatus = async (req, res, next) => {
  try {
    const result = await FollowupRepositories.confirmReply({
      customerId: req.params.customerId,
      confirmed: req.validated.confirmReply,
      actor: req.user,
    });

    if (result.notFound) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (result.noWaitingFollowup) {
      return response.error(
        res,
        'No sent follow-up is waiting for a confirmed customer reply',
        409,
      );
    }
    if (result.forbidden) {
      return response.error(res, 'Follow-up is assigned to another Staff member', 403);
    }
    if (result.invalidConfirmation) {
      return response.error(res, 'Confirm the customer reply before completing the follow-up', 400);
    }

    return response.success(res, 'Customer reply confirmation recorded successfully', {
      status: result.status,
      eventId: result.eventId,
    });
  } catch (error) {
    next(error);
  }
};

const confirmFollowupSent = async (req, res, next) => {
  try {
    const result = await FollowupRepositories.confirmSentAndWait({
      followupId: req.params.followupId,
      recommendationId: req.params.id,
      message: req.validated.message,
      messagePurpose: req.validated.messagePurpose,
      actor: req.user,
    });

    if (result.noActiveFollowup) {
      return response.error(
        res,
        'Follow-up task or recommendation not found in your branch',
        404,
      );
    }
    if (result.unverifiedLocation) {
      return response.error(
        res,
        'Legacy follow-up location has not been verified',
        409,
      );
    }
    if (result.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (result.invalidStatus) {
      return response.error(res, 'Follow-up status does not allow sending', 409);
    }
    if (result.unassigned) {
      return response.error(res, 'Follow-up has no assigned PIC', 409);
    }
    if (result.invalidPic) {
      return response.error(
        res,
        'Assigned PIC must be active in the follow-up branch',
        409,
      );
    }
    if (result.noActiveMembership) {
      return response.error(
        res,
        'Active customer membership not found in the follow-up branch',
        409,
      );
    }
    if (result.outsideContactHours) {
      const start = followupContactPolicy.contactStart;
      const end = followupContactPolicy.contactEnd;
      return response.error(
        res,
        `Messages can only be confirmed between ${start} and ${end} ${followupContactPolicy.timezone} time`,
        409,
      );
    }
    if (result.contactCooldown) {
      return response.error(
        res,
        `At least ${followupContactPolicy.minimumGapHours} hours must pass between confirmed messages to the same customer`,
        409,
      );
    }
    if (result.invalidRecommendation) {
      return response.error(
        res,
        'Linked recommendation is inconsistent with this follow-up',
        409,
      );
    }
    if (result.unapprovedRecommendation) {
      return response.error(
        res,
        'An SPV must approve the recommendation before a follow-up can be sent',
        409,
      );
    }
    if (result.forbidden) {
      return response.error(
        res,
        req.user.role === 'staff'
          ? 'Staff can only confirm follow-ups assigned to them'
          : 'Follow-ups can only be confirmed within the assigned branch',
        403,
      );
    }

    return response.success(
      res,
      'Manual delivery confirmation recorded; provider delivery is not verified',
      { ...result, deliveryEvidence: manualDeliveryEvidence },
      201,
    );
  } catch (error) {
    next(error);
  }
};

const saveFollowupDraft = async (req, res, next) => {
  try {
    const result = await FollowupRepositories.saveDraft({
      customerId: req.params.customerId,
      message: req.validated.message,
      recommendationId: req.validated.recommendation_id,
      actor: req.user,
    });

    if (result.notFound) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (result.noActiveFollowup) {
      return response.error(res, 'No active follow-up task exists', 404);
    }
    if (result.invalidRecommendation) {
      return response.error(
        res,
        'Recommendation is not available for a draft update',
        409,
      );
    }
    if (result.forbidden) {
      return response.error(res, 'Follow-up is assigned to another Staff member', 403);
    }

    return response.success(res, 'Follow-up draft saved successfully', result);
  } catch (error) {
    next(error);
  }
};

const createFollowupActivity = async (req, res, next) => {
  try {
    const event = await FollowupRepositories.createActivity({
      customerId: req.params.customerId,
      locationId: req.gymLocationId,
      ...req.validated,
      actor: req.user,
    });

    if (event.notFound) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (event.noActiveFollowup) {
      return response.error(res, 'No active follow-up task exists', 404);
    }
    if (event.forbidden) {
      return response.error(res, 'Follow-up is assigned to another Staff member', 403);
    }

    return response.success(
      res,
      'Follow-up activity created successfully',
      { event },
      201,
    );
  } catch (error) {
    next(error);
  }
};

const createFollowupProgress = async (req, res, next) => {
  try {
    const result = await FollowupRepositories.createProgressNote({
      customerId: req.params.customerId,
      locationId: req.gymLocationId,
      ...req.validated,
      actor: req.user,
    });

    if (result.notFound) {
      return response.error(res, 'Active customer not found in your branch', 404);
    }

    return response.success(
      res,
      'Follow-up progress note recorded successfully',
      { event: result.event },
      201,
    );
  } catch (error) {
    return next(error);
  }
};

const getRecommendations = async (req, res, next) => {
  try {
    const recommendations = await RecommendationRepositories.findAllRecommendations(
      req.gymLocationId,
    );
    return response.success(res, 'Follow-up recommendations retrieved', {
      recommendations,
    });
  } catch (error) {
    next(error);
  }
};

const getPriorityClassification = async (req, res, next) => {
  try {
    const result = await PriorityClassificationService.classifyCustomer({
      customerId: req.params.customerId,
      locationId: req.gymLocationId,
      predictionAt: req.validated.prediction_at || new Date(),
    });
    if (result.notFound) {
      return response.error(res, 'Active customer with consent not found', 404);
    }
    if (result.invalidPredictionAt) {
      return response.error(res, 'prediction_at must not be in the future', 400);
    }
    return response.success(
      res,
      'Priority classification result retrieved',
      result,
    );
  } catch (error) {
    next(error);
  }
};

const getDraftGeneratorStatus = async (req, res) => {
  const status = await DraftGeneratorService.getDraftGeneratorStatus();
  return response.success(res, 'Follow-up draft generator status retrieved', status);
};

const generateFollowupDraft = async (req, res, next) => {
  try {
    const target = {
      id: req.params.id,
      locationId: req.gymLocationId,
    };
    const context = await RecommendationRepositories.getDraftGenerationContext(target);
    if (context.notFound) {
      return response.error(res, 'Recommendation not found in your branch', 404);
    }
    if (context.alreadyReviewed) {
      return response.error(res, 'Only pending recommendations can receive a draft', 409);
    }
    if (context.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (context.noActiveMembership) {
      return response.error(res, 'Active customer membership not found', 409);
    }
    if (context.unsupportedContext) {
      return response.error(res, 'Recommendation context is not supported', 409);
    }

    const generated = await DraftGeneratorService.generateFollowupDraft({
      ...context,
      ...req.validated,
    });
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

    const saved = await RecommendationRepositories.saveGeneratedDraft({
      ...target,
      actorId: req.user.id,
      draft: generated.draft,
      provider: generated.provider,
      model: generated.model,
      promptVersion: generated.promptVersion,
    });
    if (saved.notFound) {
      return response.error(res, 'Recommendation not found in your branch', 404);
    }
    if (saved.alreadyReviewed) {
      return response.error(res, 'Only pending recommendations can receive a draft', 409);
    }
    if (saved.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (saved.invalidFollowup) {
      return response.error(res, 'Linked follow-up is no longer active', 409);
    }
    return response.success(res, 'Draft generated and saved for SPV review', {
      ...saved,
      draft: generated.draft,
      provider: generated.provider,
      model: generated.model,
      promptVersion: generated.promptVersion,
      persisted: true,
    });
  } catch (error) {
    return next(error);
  }
};

const generateFollowupTaskDraft = async (req, res, next) => {
  try {
    const context = await FollowupRepositories.getDraftGenerationContext({
      followupId: req.params.followupId,
      locationId: req.gymLocationId,
    });
    if (context.notFound) {
      return response.error(res, 'Follow-up not found in your branch', 404);
    }
    if (context.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    if (context.invalidStatus) {
      return response.error(res, 'Follow-up status does not allow draft generation', 409);
    }
    const generated = await DraftGeneratorService.generateFollowupDraft({
      ...context,
      ...req.validated,
    });
    if (generated.status !== 'generated') {
      return response.error(
        res,
        'The draft provider could not produce a valid draft',
        502,
        generated.code,
      );
    }
    return response.success(res, 'Follow-up draft generated', generated);
  } catch (error) {
    return next(error);
  }
};

const reviewRecommendation = async (req, res, next) => {
  try {
    const result = await RecommendationRepositories.reviewRecommendation({
      id: req.params.id,
      decision: req.params.decision,
      assignedTo: req.validated.assigned_to,
      draftMessage: req.validated.draft_message,
      note: req.validated.note,
      actorId: req.user.id,
      locationId: req.gymLocationId,
    });
    if (result.notFound) return response.error(res, 'Recommendation not found', 404);
    if (result.alreadyReviewed) {
      return response.error(res, 'Recommendation has already been reviewed', 409);
    }
    if (result.invalidAssignee) {
      return response.error(res, 'Assignee must be an active Staff account', 400);
    }
    if (result.invalidFollowup) {
      return response.error(
        res,
        'The existing follow-up is unavailable or inconsistent with the recommendation',
        409,
      );
    }
    if (result.inactiveCustomer) {
      return response.error(res, 'Active customer not found', 404);
    }
    return response.success(res, 'Recommendation reviewed successfully', result);
  } catch (error) {
    next(error);
  }
};

const dismissRecommendation = async (req, res, next) => {
  try {
    const result = await RecommendationRepositories.reviewRecommendation({
      id: req.params.id,
      decision: 'dismiss',
      note: req.validated.note,
      actorId: req.user.id,
      locationId: req.gymLocationId,
    });
    if (result.notFound) return response.error(res, 'Recommendation not found', 404);
    if (result.alreadyReviewed) {
      return response.error(res, 'Recommendation has already been reviewed', 409);
    }
    return response.success(res, 'Recommendation dismissed', result);
  } catch (error) {
    next(error);
  }
};

export {
  getFollowups,
  getFollowupDashboard,
  getFollowupHistory,
  getFollowupSentMessages,
  assignFollowup,
  updateFollowupStatus,
  confirmFollowupSent,
  saveFollowupDraft,
  createFollowupActivity,
  createFollowupProgress,
  getRecommendations,
  getPriorityClassification,
  getDraftGeneratorStatus,
  generateFollowupTaskDraft,
  generateFollowupDraft,
  reviewRecommendation,
  dismissRecommendation,
};
