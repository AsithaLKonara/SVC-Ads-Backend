import { Request, Response } from 'express';
import prisma from '../utils/db';
import { Prisma } from '@prisma/client';
import slugify from 'slugify';
import { logAuditEvent } from '../utils/audit';
import { deleteFileFromStorage } from '../services/storage.service';

export const createAd = async (req: Request, res: Response) => {
  try {
    const { title, description, price, condition, images, district, city, categoryId, status, isFeatured, contactPhone, attributes } = req.body;
    
    // User from auth middleware
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const parsedPrice = parseFloat(price);
    if (isNaN(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ message: 'Invalid price: must be a positive number' });
    }

    if (categoryId) {
      const categoryExists = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!categoryExists) {
        return res.status(400).json({ message: 'Invalid category: categoryId does not exist' });
      }
    }

    // Generate unique slug
    let baseSlug = slugify(title, { lower: true, strict: true });
    if (!baseSlug || !baseSlug.trim()) {
      const locPrefix = city ? slugify(city, { lower: true, strict: true }) : '';
      baseSlug = locPrefix ? `${locPrefix}-property` : 'property';
    }
    let slug = baseSlug;
    let counter = 1;

    while (await prisma.ad.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    const newAd = await prisma.ad.create({
      data: {
        title,
        slug,
        description,
        price: parsedPrice,
        condition,
        images: images || [],
        district,
        city,
        categoryId,
        userId,
        status: status || 'ACTIVE',
        isFeatured: isFeatured || false,
        contactPhone: contactPhone || null,
        attributes: attributes || null,
      },
      include: {
        category: true,
        user: { select: { id: true, name: true, email: true } }
      }
    });

    await logAuditEvent({
      action: 'AD_CREATED',
      entity: 'Ad',
      entityId: newAd.id,
      entityName: newAd.title,
      actorId: userId,
      actorName: newAd.user?.name,
      actorRole: req.user?.role,
      ipAddress: req.ip || req.socket.remoteAddress,
    });

    res.status(201).json(newAd);
  } catch (error) {
    console.error('Create ad error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getAds = async (req: Request, res: Response) => {
  try {
    const { category, district, city, status, isFeatured, limit, page, minPrice, maxPrice, condition, q, sort } = req.query;

    const where: Prisma.AdWhereInput = {};
    if (category) {
      // Find category and its children to filter
      const cat = await prisma.category.findUnique({
        where: { slug: String(category) },
        include: { children: true }
      });
      if (cat) {
        const categoryIds = [cat.id, ...cat.children.map((c: { id: string }) => c.id)];
        where.categoryId = { in: categoryIds };
      }
    }

    const toTitleCase = (str: string) =>
      str.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

    if (district) {
      const districts = Array.isArray(district) ? district.map(String) : [String(district)];
      const districtVariants = new Set<string>();
      districts.forEach(d => {
        districtVariants.add(d);
        districtVariants.add(d.toLowerCase());
        districtVariants.add(toTitleCase(d));
      });
      where.district = { in: Array.from(districtVariants) };
    }

    if (city) {
      const cities = Array.isArray(city) ? city.map(String) : [String(city)];
      const cityVariants = new Set<string>();
      cities.forEach(c => {
        cityVariants.add(c);
        cityVariants.add(c.toLowerCase());
        cityVariants.add(toTitleCase(c));
      });
      where.city = { in: Array.from(cityVariants) };
    }
    if (status) where.status = String(status) as any;
    if (isFeatured === 'true') where.isFeatured = true;

    if (minPrice || maxPrice) {
      where.price = {};
      if (minPrice) where.price.gte = parseFloat(String(minPrice));
      if (maxPrice) where.price.lte = parseFloat(String(maxPrice));
    }

    if (condition) {
      const conditions = Array.isArray(condition) ? condition.map(String) : [String(condition)];
      const condVariants = new Set<string>();
      conditions.forEach(c => {
        condVariants.add(c);
        if (c.toLowerCase() === "brand new") {
          condVariants.add("New");
          condVariants.add("Brand New");
        }
      });
      where.condition = { in: Array.from(condVariants) };
    }

    if (q) {
      where.OR = [
        { title: { contains: String(q), mode: 'insensitive' } },
        { description: { contains: String(q), mode: 'insensitive' } },
        { city: { contains: String(q), mode: 'insensitive' } },
        { district: { contains: String(q), mode: 'insensitive' } },
        { category: { name: { contains: String(q), mode: 'insensitive' } } }
      ];
    }

    // Pagination
    const pageNumber = page ? parseInt(String(page)) : 1;
    const limitNumber = limit ? parseInt(String(limit)) : 12;
    const skip = (pageNumber - 1) * limitNumber;

    // Sorting
    let orderBy: Prisma.AdOrderByWithRelationInput = { createdAt: 'desc' };
    if (sort === 'price-asc') {
      orderBy = { price: 'asc' };
    } else if (sort === 'price-desc') {
      orderBy = { price: 'desc' };
    } else if (sort === 'newest') {
      orderBy = { createdAt: 'desc' };
    }

    const [ads, total] = await Promise.all([
      prisma.ad.findMany({
        where,
        take: limitNumber,
        skip,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          user: { select: { id: true, name: true } }
        },
        orderBy,
      }),
      prisma.ad.count({ where })
    ]);

    res.json({
      data: ads,
      total,
      page: pageNumber,
      totalPages: Math.ceil(total / limitNumber),
      limit: limitNumber
    });
  } catch (error) {
    console.error('Get ads error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getAdByIdOrSlug = async (req: Request, res: Response) => {
  try {
    const { identifier } = req.params;
    const idString = String(identifier);
    
    // Check if identifier is a UUID or a slug
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idString);
    
    const ad = await prisma.ad.findUnique({
      where: isUuid ? { id: idString } : { slug: idString },
      include: {
        category: true,
        user: { select: { id: true, name: true, email: true } }
      }
    });

    if (!ad) {
      return res.status(404).json({ message: 'Ad not found' });
    }

    res.json(ad);
  } catch (error) {
    console.error('Get ad error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getLocationStats = async (req: Request, res: Response) => {
  try {
    const stats = await prisma.ad.groupBy({
      by: ['district'],
      where: {
        status: 'ACTIVE'
      },
      _count: {
        id: true,
      },
      orderBy: {
        _count: {
          id: 'desc'
        }
      }
    });

    const formattedStats = stats.map(s => ({
      district: s.district,
      count: s._count.id
    }));

    res.json(formattedStats);
  } catch (error) {
    console.error('Error in getLocationStats:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const updateAd = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { title, description, price, condition, images, district, city, categoryId, status, isFeatured, contactPhone, attributes } = req.body;
    
    // Check if ad exists
    const existingAd = await prisma.ad.findUnique({ where: { id } });
    if (!existingAd) {
      return res.status(404).json({ message: 'Ad not found' });
    }

    if (req.user?.role !== 'ADMIN' && existingAd.userId !== req.user?.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to modify this ad' });
    }

    const data: Prisma.AdUncheckedUpdateInput = {
      title,
      description,
      condition,
      district,
      city,
      categoryId,
    };

    if (price !== undefined) {
      const parsedPrice = parseFloat(price);
      if (isNaN(parsedPrice) || parsedPrice < 0) {
        return res.status(400).json({ message: 'Invalid price: must be a positive number' });
      }
      data.price = parsedPrice;
    }

    if (categoryId) {
      const categoryExists = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!categoryExists) {
        return res.status(400).json({ message: 'Invalid category: categoryId does not exist' });
      }
    }

    if (images) data.images = images;
    if (status) data.status = status;
    if (isFeatured !== undefined) {
      if (req.user?.role !== 'ADMIN') {
        return res.status(403).json({ message: 'Forbidden: Only admins can feature ads' });
      }
      data.isFeatured = isFeatured;
    }
    if (contactPhone !== undefined) data.contactPhone = contactPhone;
    if (attributes !== undefined) data.attributes = attributes;

    // If title changed, update slug
    if (title && title !== existingAd.title) {
      let baseSlug = slugify(title, { lower: true, strict: true });
      if (!baseSlug || !baseSlug.trim()) {
        const targetCity = city || existingAd.city;
        const locPrefix = targetCity ? slugify(targetCity, { lower: true, strict: true }) : '';
        baseSlug = locPrefix ? `${locPrefix}-property` : 'property';
      }
      let slug = baseSlug;
      let counter = 1;

      while (await prisma.ad.findFirst({ where: { slug, id: { not: id } } })) {
        slug = `${baseSlug}-${counter}`;
        counter++;
      }
      data.slug = slug;
    }

    const updatedAd = await prisma.ad.update({
      where: { id },
      data,
      include: {
        category: true
      }
    });

    if (Array.isArray(images) && Array.isArray(existingAd.images)) {
      const nextUrls = new Set(images.filter((item): item is string => typeof item === 'string'));
      const removedUrls = (existingAd.images as unknown[])
        .filter((item): item is string => typeof item === 'string' && !nextUrls.has(item));
      if (removedUrls.length > 0) {
        await Promise.all(removedUrls.map((url) => deleteFileFromStorage(url)));
      }
    }

    await logAuditEvent({
      action: 'AD_UPDATED',
      entity: 'Ad',
      entityId: updatedAd.id,
      entityName: updatedAd.title,
      actorId: req.user?.userId,
      actorRole: req.user?.role,
      metadata: { updatedFields: Object.keys(data) },
      ipAddress: req.ip || req.socket.remoteAddress,
    });

    res.json(updatedAd);
  } catch (error) {
    console.error('Update ad error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const toggleAdStatus = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { status } = req.body;

    if (!['ACTIVE', 'INACTIVE'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const existingAd = await prisma.ad.findUnique({ where: { id } });
    if (!existingAd) {
      return res.status(404).json({ message: 'Ad not found' });
    }
    if (req.user?.role !== 'ADMIN' && existingAd.userId !== req.user?.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to modify this ad' });
    }

    const updatedAd = await prisma.ad.update({
      where: { id },
      data: { status },
    });

    await logAuditEvent({
      action: 'AD_STATUS_CHANGED',
      entity: 'Ad',
      entityId: updatedAd.id,
      entityName: updatedAd.title,
      actorId: req.user?.userId,
      actorRole: req.user?.role,
      metadata: { newStatus: status },
      ipAddress: req.ip || req.socket.remoteAddress,
    });

    res.json(updatedAd);
  } catch (error) {
    console.error('Toggle ad status error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const deleteAd = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    
    // Fetch before deleting so we have name and media for audit log & storage cleanup
    const existing = await prisma.ad.findUnique({ where: { id }, select: { title: true, userId: true, images: true } });
    if (!existing) {
      return res.status(404).json({ message: 'Ad not found' });
    }

    if (req.user?.role !== 'ADMIN' && existing.userId !== req.user?.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to delete this ad' });
    }

    await prisma.ad.delete({ where: { id } });

    if (Array.isArray(existing.images)) {
      const mediaUrls = existing.images.filter((item): item is string => typeof item === 'string');
      if (mediaUrls.length > 0) {
        await Promise.all(mediaUrls.map((url) => deleteFileFromStorage(url)));
      }
    }

    await logAuditEvent({
      action: 'AD_DELETED',
      entity: 'Ad',
      entityId: id,
      entityName: existing?.title,
      actorId: req.user?.userId,
      actorRole: req.user?.role,
      ipAddress: req.ip || req.socket.remoteAddress,
    });
    
    res.json({ message: 'Ad deleted successfully' });
  } catch (error) {
    console.error('Delete ad error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getAdsSitemap = async (req: Request, res: Response) => {
  try {
    // Self-heal any ads with missing/empty slugs
    const emptySlugAds = await prisma.ad.findMany({
      where: { slug: '' },
      select: { id: true, city: true, district: true }
    });
    for (const item of emptySlugAds) {
      const locPrefix = item.city ? slugify(item.city, { lower: true, strict: true }) : (item.district ? slugify(item.district, { lower: true, strict: true }) : 'property');
      const newSlug = `${locPrefix || 'property'}-${item.id.slice(0, 8)}`;
      await prisma.ad.update({ where: { id: item.id }, data: { slug: newSlug } });
    }

    const ads = await prisma.ad.findMany({
      where: {
        status: 'ACTIVE',
        slug: { not: '' },
      },
      select: {
        slug: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
    res.status(200).json(ads);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching ads sitemap' });
  }
};
