import { sendOk } from "../libs/api-response.js";
import { listDeliveries, retryDelivery } from "../services/banking-notification.service.js";
import { listInbox, markAllRead, markRead, unreadCount } from "../services/notification-inbox.service.js";
import { bankingContext } from "./customers.controller.js";

/** Personal inbox: always the signed-in user's own notifications. */
export const getInbox = async (req, res) => sendOk(res, await listInbox(req.valid.query, req.auth.user.id));
export const getUnreadCount = async (req, res) => sendOk(res, { unread: await unreadCount(req.auth.user.id) });
export const patchRead = async (req, res) => sendOk(res, await markRead(req.valid.params.id, req.auth.user.id));
export const postReadAll = async (req, res) => sendOk(res, await markAllRead(req.auth.user.id));

/** Administrator delivery management (masked recipients, sanitised outcomes). */
export const getDeliveries = async (req, res) => sendOk(res, await listDeliveries(req.valid.query));
export const postRetryDelivery = async (req, res) => sendOk(res, await retryDelivery(req.valid.params.id, bankingContext(req)));
