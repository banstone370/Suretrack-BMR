import { NextFunction, Request, Response } from 'express';
import { User } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/authTokens.js';
import { effectivePermissions } from '../workflow/permissions.js';

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
  }
  try {
    const token = header.slice(7);
    const payload = verifyAccessToken(token);
    // Load the live account so role/permission changes and deactivation apply immediately.
    const user = await User.findById(payload.sub).select('-passwordHash');
    if (!user || !user.isActive) {
      return next(new AppError(401, 'UNAUTHORIZED', 'User not found or inactive'));
    }
    req.user = {
      id: user.id,
      employeeId: user.employeeId,
      name: user.name,
      email: user.email,
      role: user.role,
      permissions: effectivePermissions(user),
    };
    return next();
  } catch {
    return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired token'));
  }
}
