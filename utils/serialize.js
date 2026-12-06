export function sanitizeUser(user) {
  const { passwordHash: _removed, ...rest } = user;
  return rest;
}

export function sanitizePublicUserSummary(user) {
  if (!user) return null;
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    city: user.city,
    area: user.area,
    avatar: user.avatar,
  };
}

export function hydrateService(service, users, profiles) {
  const provider = users.get(service.provider);
  const profile = profiles.get(service.providerProfile);
  return {
    ...service,
    provider: sanitizePublicUserSummary(provider),
    providerProfile: profile
      ? {
          _id: profile._id,
          businessName: profile.businessName,
          verificationStatus: profile.verificationStatus,
          availability: profile.availability,
          ratingAverage: profile.ratingAverage,
          reviewCount: profile.reviewCount,
          completedJobs: profile.completedJobs,
        }
      : null,
  };
}

export function hydrateBooking(booking, users, profiles) {
  const customer = users.get(booking.customer);
  const provider = users.get(booking.provider);
  const profile = profiles.get(booking.providerProfile);
  return {
    ...booking,
    customer: sanitizePublicUserSummary(customer),
    provider: sanitizePublicUserSummary(provider),
    providerProfile: profile
      ? {
          _id: profile._id,
          businessName: profile.businessName,
          verificationStatus: profile.verificationStatus,
        }
      : null,
  };
}

export function hydrateReview(review, users) {
  const customer = users.get(review.customer);
  return {
    ...review,
    customer: customer ? { _id: customer._id, name: customer.name } : null,
  };
}
