import { Injectable, BadRequestException } from '@nestjs/common';
import { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findOne(username: string): Promise<User | null> {
    const clean = (username || '').trim();
    if (!clean) return null;
    const exact = await this.prisma.user.findUnique({
      where: { username: clean },
      include: { role: true },
    });
    if (exact) return exact;
    return this.prisma.user.findFirst({
      where: { username: { equals: clean, mode: 'insensitive' } },
      include: { role: true },
    });
  }

  async findById(id: number): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
      include: { role: true },
    });
  }

  async findAll() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        username: true,
        name: true,
        vehicleNo: true,
        driverPhone: true,
        salesPersonPhone: true,
        roleId: true,
        role: true,
        createdAt: true,
      },
      orderBy: { id: 'asc' },
    });
  }

  async create(username: string, pass: string): Promise<User> {
    let role = await this.prisma.role.findFirst();
    if (!role) {
      role = await this.prisma.role.create({
        data: { name: 'Admin', permissions: ['ALL'] }
      });
    }

    return this.prisma.user.upsert({
      where: { username },
      update: {
        password: pass,
        roleId: role.id,
      },
      create: {
        username,
        password: pass,
        name: username,
        roleId: role.id,
      },
      include: { role: true },
    });
  }

  async createUser(data: any) {
    const cleanUsername = (data.username || '').trim();
    const cleanName = (data.name || '').trim() || cleanUsername;
    if (!cleanUsername) {
      throw new BadRequestException('Username is required.');
    }
    const existing = await this.prisma.user.findFirst({
      where: { username: { equals: cleanUsername, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(`Username "${cleanUsername}" already exists.`);
    }
    return this.prisma.user.create({
      data: {
        username: cleanUsername,
        password: data.password,
        name: cleanName,
        vehicleNo: data.vehicleNo?.trim() || null,
        driverPhone: data.driverPhone?.trim() || null,
        salesPersonPhone: data.salesPersonPhone?.trim() || null,
        roleId: Number(data.roleId),
      },
      include: { role: true },
    });
  }

  async updatePassword(userId: number, hash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { password: hash },
    });
  }

  async updateUser(id: number, data: any) {
    const updateData: any = {};
    if (data.username !== undefined) updateData.username = String(data.username).trim();
    if (data.name !== undefined) updateData.name = String(data.name).trim();
    if (data.roleId !== undefined) updateData.roleId = Number(data.roleId);
    if (data.vehicleNo !== undefined) {
      updateData.vehicleNo = data.vehicleNo?.trim() || null;
    }
    if (data.driverPhone !== undefined) {
      updateData.driverPhone = data.driverPhone?.trim() || null;
    }
    if (data.salesPersonPhone !== undefined) {
      updateData.salesPersonPhone = data.salesPersonPhone?.trim() || null;
    }
    if (data.password && data.password.trim() !== '') {
      updateData.password = data.password;
    }
    return this.prisma.user.update({
      where: { id },
      data: updateData,
      include: { role: true },
    });
  }

  async deleteUser(id: number) {
    return this.prisma.user.delete({
      where: { id },
    });
  }
}
